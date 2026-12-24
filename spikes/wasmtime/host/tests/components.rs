//! What the trial asks of wasmtime, with the committed test plugin and a core made of a script.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::thread::JoinHandle;
use std::time::Duration;
use std::{fs, thread};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{
    Held, IncomingStream, LinkClosed, LinkEvent, MessageTransport, OutgoingStream, StreamError,
};
use fdash_contracts::Json;
use fdash_wasm_host_trial::component_cache::{ComponentCache, Origin};
use fdash_wasm_host_trial::limits::{Limits, engine};
use fdash_wasm_host_trial::plugin::serve;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};
use wasmtime::component::Component;

const TEST_PLUGIN: &[u8] = include_bytes!("../../../../tooling/wasm-test-plugin/plugin.wasm");

#[derive(Debug)]
struct ToCore(Mutex<Sender<Json>>);

impl MessageTransport for ToCore {
    fn send(&self, message: String) -> bool {
        self.0
            .lock()
            .unwrap()
            .send(Json::parse(&message).unwrap())
            .is_ok()
    }
    fn wait_until_sent(&self) -> bool {
        true
    }
    fn open_stream(&self) -> Box<dyn OutgoingStream> {
        unimplemented!("the test plugin sends no bytes")
    }
    fn close(&self) {}
}

#[derive(Debug)]
struct Pieces(u32, VecDeque<Bytes>);

#[async_trait]
impl IncomingStream for Pieces {
    fn id(&self) -> u32 {
        self.0
    }
    async fn next(&mut self) -> Option<Result<Bytes, StreamError>> {
        self.next_blocking()
    }
    fn next_blocking(&mut self) -> Option<Result<Bytes, StreamError>> {
        self.1.pop_front().map(Ok)
    }
}

const _: fn(LinkClosed) = |_| ();

/// The core's side of one plugin.
struct Core {
    sent: Receiver<Json>,
    events: UnboundedSender<LinkEvent>,
    plugin: JoinHandle<wasmtime::Result<usize>>,
}

impl Core {
    fn start(limits: Limits) -> Self {
        let (to_core, sent) = channel();
        let (events, arriving) = unbounded_channel();
        let plugin = thread::spawn(move || {
            let engine = engine()?;
            let load = || Component::from_binary(&engine, TEST_PLUGIN);
            let transport = Box::new(ToCore(Mutex::new(to_core)));
            let runtime = tokio::runtime::Builder::new_current_thread().build()?;
            runtime.block_on(serve(&engine, load, limits, transport, arriving))
        });
        Self {
            sent,
            events,
            plugin,
        }
    }
    fn say(&self, text: &str) {
        self.events
            .send(LinkEvent::Message(
                Json::parse(text).unwrap(),
                Held::default(),
            ))
            .unwrap();
    }
    /// A call with the id 7, that of `CALL`.
    fn call(&self, method: &str, params: &str) {
        self.say(&format!(
            r#"{{"jsonrpc":"2.0","id":7,"method":"{method}","params":{params}}}"#
        ));
    }
    fn next(&self) -> String {
        self.sent
            .recv_timeout(Duration::from_secs(20))
            .unwrap()
            .to_text()
    }
    /// The answer to a call that asks the core nothing.
    fn answer(&self, method: &str, params: &str) -> String {
        self.call(method, params);
        self.next()
    }
    /// The link is gone; how the plugin ended.
    fn end(self) -> wasmtime::Result<usize> {
        drop(self.events);
        self.plugin.join().unwrap()
    }
}

fn plugin() -> Core {
    Core::start(Limits::default())
}

fn result(result: &str) -> String {
    format!(r#"{{"jsonrpc":"2.0","id":7,"result":{result}}}"#)
}

const CALL: &str = r#""call":{"id":7,"caller":{"userId":"owner","displayName":"Owner"}}"#;

fn command(name: &str) -> String {
    format!(
        r#"{{{CALL},"request":{{"commandId":"test.{name}","selection":[{{"rootId":"a","mounts":[],"segments":[{{"tag":"text","val":"x"}}]}}],"cwd":{{"rootId":"a","mounts":[],"segments":[]}},"layout":"dual","pointer":"fine","formValues":{{"k":[1,null]}}}}}}"#
    )
}

fn task(name: &str, selection: &str) -> String {
    format!(r#"{{{CALL},"request":{{"taskId":"{name}","input":{{"selection":[{selection}]}}}}}}"#)
}

const FILE: &str = r#"{"rootId":"a","mounts":[],"segments":[{"tag":"text","val":"f"}]}"#;

#[test]
fn the_world_runs_as_it_is() {
    let core = plugin();
    let hello = r#"{"hello":{"hostVersion":"1","sdkVersions":["0.5.0"],"capabilities":[],"context":"host","pluginId":"test"}}"#;
    assert_eq!(
        core.answer("lifecycle.hello", hello),
        result(r#"{"sdkVersion":"0.1.0","requires":[],"uses":[]}"#)
    );
    assert_eq!(
        core.answer(
            "lifecycle.activate",
            r#"{"activation":{"event":"onCommand:x"}}"#
        ),
        result("null")
    );
    assert_eq!(
        core.answer("commands.invoke", &command("echo")),
        result(r#"{"tag":"showMessage","val":{"level":"info","text":"selected 1"}}"#)
    );
    assert_eq!(
        core.answer("commands.invoke", &command("plan")),
        result(
            r#"{"tag":"submitPlan","val":{"title":"Create from-plugin","operations":[{"tag":"mkdir","val":{"path":{"rootId":"a","mounts":[],"segments":[{"tag":"text","val":"from-plugin"}]}}}],"conflictPolicy":"skip"}}"#
        )
    );
    // `input` is JSON text inside the component and a value outside.
    assert!(
        core.answer("commands.invoke", &command("task-hash"))
            .contains(r#""input":{"selection":[{"#)
    );
    assert!(
        core.answer("vfs.stat", "{}")
            .contains(r#""code":"unsupported""#)
    );
    assert!(core.end().unwrap() > 1 << 16);
}

#[test]
fn a_host_call_waits_for_its_answer_and_holds_up_no_other_call() {
    let core = plugin();
    core.call("tasks.run", &task("kv", ""));
    assert_eq!(
        core.next(),
        r#"{"jsonrpc":"2.0","id":1,"method":"kv.get","params":{"call":7,"scope":"user","key":"runs"}}"#
    );
    core.say(&format!(
        r#"{{"jsonrpc":"2.0","id":8,"method":"commands.invoke","params":{}}}"#,
        command("echo")
    ));
    assert!(
        core.next()
            .contains(r#""id":8,"result":{"tag":"showMessage""#)
    );
    core.say(r#"{"jsonrpc":"2.0","id":1,"result":41}"#);
    assert_eq!(
        core.next(),
        r#"{"jsonrpc":"2.0","id":2,"method":"kv.set","params":{"call":7,"scope":"user","key":"runs","value":42}}"#
    );
    core.say(r#"{"jsonrpc":"2.0","id":2,"result":null}"#);
    assert!(core.next().contains(r#""rows":[{"runs":42}]"#));
}

#[test]
fn an_error_of_the_core_reaches_the_plugin_and_comes_back() {
    let core = plugin();
    core.call("tasks.run", &task("escape", ""));
    core.next();
    core.say(r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"no","data":{"code":"permissionDenied","message":"no","details":{"a":1}}}}"#);
    let answer = core.next();
    assert!(
        answer.contains(r#""data":{"code":"permissionDenied","message":"no","details":{"a":1}}"#),
        "{answer}"
    );
}

#[test]
fn a_cancelled_call_ends_its_wait() {
    let core = plugin();
    core.call("tasks.run", &task("ask", ""));
    assert!(core.next().contains(r#""method":"job.ask""#));
    core.say(r#"{"jsonrpc":"2.0","method":"$/cancel","params":{"id":7}}"#);
    assert!(core.next().contains(r#""code":"cancelled""#));
}

#[test]
fn a_file_is_read_in_the_pieces_the_plugin_asks_for() {
    let core = plugin();
    core.call("tasks.run", &task("hash", FILE));
    while !core.next().contains("files.read") {}
    core.say(r#"{"jsonrpc":"2.0","id":1,"result":5}"#);
    // Later than the answer that names it, in pieces larger than the plugin takes.
    let pieces = [vec![1; 200_000], vec![2; 3]].map(Bytes::from).into();
    core.events
        .send(LinkEvent::Stream(Box::new(Pieces(5, pieces))))
        .unwrap();
    let answer = std::iter::repeat_with(|| core.next()).find(|sent| sent.contains(r#""id":7"#));
    assert!(
        answer
            .unwrap()
            .contains(r#""rows":[{"name":"f","size":200003}]"#)
    );
}

#[test]
fn a_panic_is_a_trap_and_ends_the_plugin() {
    let core = plugin();
    core.call("commands.invoke", &command("crash"));
    let trap = core.plugin.join().unwrap().unwrap_err();
    assert_eq!(
        trap.downcast_ref::<wasmtime::Trap>(),
        Some(&wasmtime::Trap::UnreachableCodeReached),
        "{trap:#}"
    );
}

#[test]
fn a_plugin_gets_no_more_memory_than_its_limit() {
    let little = Core::start(Limits {
        memory_bytes: Some(1 << 16),
    });
    let answer = little.answer("commands.invoke", &command("echo"));
    assert!(
        answer.contains("failed to load") && answer.contains("memory"),
        "{answer}"
    );
}

#[test]
fn the_compiled_form_is_used_only_as_it_was_written() {
    let folder = tempfile::tempdir().unwrap();
    let cache = ComponentCache::open(folder.path()).unwrap();
    let engine = engine().unwrap();
    let origin = |cache: &ComponentCache, engine| cache.load(engine, TEST_PLUGIN).unwrap().1;
    assert_eq!(origin(&cache, &engine), Origin::Compiled);
    assert_eq!(origin(&cache, &engine), Origin::Cached);

    // One changed byte of the code, a cut file, and a file made with another key.
    let at = cache.file(&engine, TEST_PLUGIN);
    let good = fs::read(&at).unwrap();
    let mut changed = good.clone();
    let middle = changed.len() / 2;
    changed[middle] ^= 1;
    for bad in [changed.as_slice(), &good[..good.len() / 2], &[]] {
        fs::write(&at, bad).unwrap();
        assert_eq!(origin(&cache, &engine), Origin::Refused);
        assert_eq!(origin(&cache, &engine), Origin::Cached);
    }
    let other = ComponentCache {
        folder: cache.folder.clone(),
        key: [1; 32],
    };
    assert_eq!(origin(&other, &engine), Origin::Refused);
}
