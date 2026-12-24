//! Counterpart of `packages/job-runtime/src/test-support/scripted-sandbox.ts`: plugin processes whose
//! plugin is a closure of the test.

use std::collections::HashMap;
use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;

use fdash_application::ports::{
    IncomingStream, KillSignal, LinkEvent, LinkEvents, ManagedProcess, MessageTransport,
    OutgoingStream, ProcessLauncher, ProcessSpec, StartedProcess,
};
use fdash_application::testing::{InMemoryTransport, Recording, transport_pair};
use fdash_contracts::Json;
use fdash_domain::DomainError;

use crate::supervisor::{field, text, text_of};

/// A JSON value, or the error object of JSON-RPC.
pub(crate) type Answer = Result<String, String>;
type Script = dyn Fn(&Plugin, &str, &Json) -> Answer + Send + Sync;

pub(crate) const ACCEPTED: &str = r#"{"sdkVersion":"0.1.0","requires":[],"uses":[]}"#;

/// Starts "processes" in which the script answers every guest call but `lifecycle.hello`, each on a
/// thread of its own.
#[derive(Clone)]
pub(crate) struct ScriptedSandboxes {
    pub(crate) specs: Recording<ProcessSpec>,
    pub(crate) signals: Recording<KillSignal>,
    hello: String,
    script: Arc<Script>,
}

impl fmt::Debug for ScriptedSandboxes {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.specs.fmt(formatter)
    }
}

impl ScriptedSandboxes {
    pub(crate) fn new(
        hello: &str,
        script: impl Fn(&Plugin, &str, &Json) -> Answer + Send + Sync + 'static,
    ) -> Self {
        Self {
            specs: Recording::default(),
            signals: Recording::default(),
            hello: hello.to_owned(),
            script: Arc::new(script),
        }
    }
}

impl ProcessLauncher for ScriptedSandboxes {
    fn spawn(&self, spec: &ProcessSpec) -> Result<StartedProcess, DomainError> {
        self.specs.push(spec.clone());
        let [(core, events), (plugin, from_core)] = transport_pair();
        let is_deaf = Arc::<AtomicBool>::default();
        let plugin = Plugin(Arc::new(PluginEnd {
            link: plugin,
            is_deaf: Arc::clone(&is_deaf),
            state: Mutex::default(),
            cancelled: (Mutex::default(), Condvar::new()),
        }));
        let (hello, script) = (self.hello.clone(), Arc::clone(&self.script));
        thread::spawn(move || plugin.serve(from_core, &hello, &script));
        let signals = self.signals.clone();
        Ok(StartedProcess {
            process: Arc::new(ScriptedProcess {
                core,
                signals,
                is_deaf,
            }),
            // They end with the link, as those of a process that ended.
            events,
        })
    }
}

/// The core's end.
#[derive(Debug)]
struct ScriptedProcess {
    core: InMemoryTransport,
    signals: Recording<KillSignal>,
    is_deaf: Arc<AtomicBool>,
}

impl MessageTransport for ScriptedProcess {
    fn send(&self, message: String) -> bool {
        self.core.send(message)
    }

    fn waiting_bytes(&self) -> usize {
        let is_deaf = self.is_deaf.load(Ordering::SeqCst);
        if is_deaf { usize::MAX } else { 0 }
    }

    fn wait_until_sent(&self) -> bool {
        self.core.wait_until_sent()
    }

    fn open_stream(&self) -> Box<dyn OutgoingStream> {
        self.core.open_stream()
    }

    fn close(&self) {
        self.core.close();
    }
}

impl ManagedProcess for ScriptedProcess {
    fn pid(&self) -> u32 {
        4242
    }

    fn kill(&self, signal: KillSignal) {
        self.signals.push(signal);
        self.core.close();
    }
}

/// The plugin's end, for the script.
#[derive(Debug, Clone)]
pub(crate) struct Plugin(Arc<PluginEnd>);

#[derive(Debug)]
struct PluginEnd {
    link: InMemoryTransport,
    is_deaf: Arc<AtomicBool>,
    state: Mutex<State>,
    cancelled: (Mutex<bool>, Condvar),
}

#[derive(Debug, Default)]
struct State {
    last_id: u64,
    waiting: HashMap<u64, Sender<Json>>,
    streams: HashMap<u32, Box<dyn IncomingStream>>,
}

impl Plugin {
    /// Calls a host import and waits for its answer: the result, or the code of the error.
    pub(crate) fn request(&self, method: &str, params: &str) -> Result<Json, String> {
        let (sender, answer) = channel();
        let id = {
            let mut state = self.0.state.lock().unwrap();
            state.last_id += 1;
            let id = state.last_id;
            state.waiting.insert(id, sender);
            id
        };
        self.send(&format!(
            r#""id":{id},"method":"{method}","params":{params}"#
        ));
        let answer = answer.recv().map_err(|_| "ended".to_owned())?;
        match field(&answer, &["result"]) {
            Some(result) => Ok(result.clone()),
            None => Err(text(&answer, &["error", "data", "code"])
                .unwrap_or("cancelled")
                .to_owned()),
        }
    }

    pub(crate) fn notify(&self, method: &str, params: &str) {
        self.send(&format!(r#""method":"{method}","params":{params}"#));
    }

    /// Opens a stream toward the core for a running call.
    pub(crate) fn open_stream(&self, call: u64) -> Box<dyn OutgoingStream> {
        let stream = self.0.link.open_stream();
        let id = stream.id();
        self.notify("$/stream", &format!(r#"{{"call":{call},"stream":{id}}}"#));
        stream
    }

    /// All of a stream that an answer named, `None` when it was aborted.
    pub(crate) fn read_stream(&self, id: &Json) -> Option<String> {
        let id: u32 = id.to_text().parse().expect("a stream id");
        let stream = self.0.state.lock().unwrap().streams.remove(&id);
        text_of(stream.expect("the stream came before its answer"))
    }

    /// Returns when the core cancelled a call.
    pub(crate) fn wait_for_cancel(&self) {
        let (is_cancelled, told) = &self.0.cancelled;
        let is_cancelled = is_cancelled.lock().unwrap();
        drop(told.wait_while(is_cancelled, |is_cancelled| !*is_cancelled));
    }

    /// From now on the core sees that nothing it says is read.
    pub(crate) fn stop_reading(&self) {
        self.0.is_deaf.store(true, Ordering::SeqCst);
    }

    /// Sends a message that is not the protocol.
    pub(crate) fn babble(&self) {
        self.0.link.send(r#"{"hello":"world"}"#.to_owned());
    }

    pub(crate) fn crash(&self) {
        self.0.link.close();
    }

    fn send(&self, fields: &str) {
        self.0.link.send(format!(r#"{{"jsonrpc":"2.0",{fields}}}"#));
    }

    fn serve(&self, mut from_core: LinkEvents, hello: &str, script: &Arc<Script>) {
        while let Some(event) = from_core.blocking_recv() {
            match event {
                LinkEvent::Message(message, _) => self.receive(message, hello, script),
                LinkEvent::Stream(stream) => {
                    let mut state = self.0.state.lock().unwrap();
                    state.streams.insert(stream.id(), stream);
                }
                _ => self.0.state.lock().unwrap().waiting.clear(),
            }
        }
    }

    fn receive(&self, message: Json, hello: &str, script: &Arc<Script>) {
        let id = field(&message, &["id"]).map(Json::to_text);
        let Some(method) = text(&message, &["method"]).map(str::to_owned) else {
            let id = id.expect("an answer has an id").parse().unwrap();
            let waiting = self.0.state.lock().unwrap().waiting.remove(&id);
            drop(waiting.expect("it was asked for").send(message));
            return;
        };
        match (method.as_str(), id) {
            ("lifecycle.hello", Some(id)) => self.send(&format!(r#""id":{id},"result":{hello}"#)),
            (_, Some(id)) => {
                let (plugin, script) = (self.clone(), Arc::clone(script));
                thread::spawn(move || {
                    let params = field(&message, &["params"]).expect("parameters");
                    let answer = match script(&plugin, &method, params) {
                        Ok(result) => format!(r#""result":{result}"#),
                        Err(error) => format!(r#""error":{error}"#),
                    };
                    plugin.send(&format!(r#""id":{id},{answer}"#));
                });
            }
            ("$/cancel", None) => {
                let (is_cancelled, told) = &self.0.cancelled;
                *is_cancelled.lock().unwrap() = true;
                told.notify_all();
            }
            _ => panic!("Unexpected {method}"),
        }
    }
}

/// The id of the guest call with these parameters.
pub(crate) fn call_of(params: &Json) -> u64 {
    let id = field(params, &["call", "id"]).expect("a call id");
    id.to_text().parse().unwrap()
}

/// The error object of a call that fails with this code.
pub(crate) fn error(code: &str) -> String {
    if code == "cancelled" {
        return r#"{"code":-32800,"message":"stop"}"#.to_owned();
    }
    format!(r#"{{"code":-32000,"message":"no","data":{{"code":"{code}","message":"no"}}}}"#)
}
