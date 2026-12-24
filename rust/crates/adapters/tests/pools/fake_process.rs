//! Processes that a test plays over links in memory, and time that it moves.

use std::process::{Command, Output};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use fdash_application::ports::{
    ExitStatus, Held, IncomingStream, KillSignal, LinkEvent, LinkEvents, ManagedProcess,
    MessageTransport, OutgoingStream, ProcessLauncher, ProcessSpec, StartedProcess,
};
use fdash_application::testing::{InMemoryTransport, Recording, transport_pair};
use fdash_contracts::WORKER_PROTOCOL_VERSION;
use fdash_domain::DomainError;
use fdash_json::Json;
use tokio::sync::mpsc::{self, UnboundedSender};

/// Lets every task run until all of them wait. The clock stands still meanwhile.
pub(crate) async fn settle() {
    for _ in 0..100 {
        tokio::task::yield_now().await;
    }
}

pub(crate) async fn advance(time: Duration) {
    tokio::time::advance(time).await;
    settle().await;
}

pub(crate) fn seconds(seconds: u64) -> Duration {
    Duration::from_secs(seconds)
}

/// Runs an ignored test in a process of its own: other tests measure the memory of the one they share.
pub(crate) fn run_alone(test: &str) -> Output {
    Command::new(std::env::current_exe().expect("this program"))
        .args(["--ignored", "--exact", test, "--nocapture"])
        .output()
        .expect("the test runs")
}

/// A process played by the test.
#[derive(Debug)]
pub(crate) struct FakeProcess {
    server: InMemoryTransport,
    worker: InMemoryTransport,
    from_server: Mutex<LinkEvents>,
    /// Streams of the server that a listener put aside.
    streams: Recording<Box<dyn IncomingStream>>,
    pub signals: Recording<KillSignal>,
    /// A process stuck in the kernel (a hung mount): signals do not end it.
    pub stuck: AtomicBool,
    /// Ends when the link closes and on SIGTERM, as a plugin host does; a worker does neither here.
    pub obedient: AtomicBool,
    /// What the process has not read of the messages it was sent.
    pub unread_bytes: AtomicUsize,
    /// What each message adds to them: a process that reads no more.
    pub unread_per_message: AtomicUsize,
    exit: Mutex<Option<UnboundedSender<ExitStatus>>>,
    to_pool: UnboundedSender<LinkEvent>,
}

impl FakeProcess {
    fn start() -> (Arc<Self>, LinkEvents) {
        let [(server, mut to_pool), (worker, from_server)] = transport_pair();
        let (events, pool_events) = mpsc::unbounded_channel();
        let to_pool_directly = events.clone();
        let (exit, mut exited) = mpsc::unbounded_channel();
        // What a real process does: the exit is told after everything it had sent.
        tokio::spawn(async move {
            while let Some(event) = to_pool.recv().await {
                let is_last = matches!(event, LinkEvent::Disconnected);
                drop(events.send(event));
                if is_last {
                    break;
                }
            }
            if let Some(status) = exited.recv().await {
                drop(events.send(LinkEvent::Exited(status)));
            }
        });
        let process = Arc::new(Self {
            server,
            worker,
            from_server: Mutex::new(from_server),
            streams: Recording::default(),
            signals: Recording::default(),
            stuck: AtomicBool::default(),
            obedient: AtomicBool::default(),
            unread_bytes: AtomicUsize::default(),
            unread_per_message: AtomicUsize::default(),
            exit: Mutex::new(Some(exit)),
            to_pool: to_pool_directly,
        });
        (process, pool_events)
    }

    /// The process sends a message.
    pub(crate) fn say(&self, message: &str) {
        self.worker.send(message.to_owned());
    }

    /// The process sends a message that counts one in `memory` until it is handled.
    pub(crate) fn say_counted(&self, message: &str, memory: &Arc<AtomicUsize>) {
        let message = Json::parse(message).expect("JSON");
        let event = LinkEvent::Message(message, Held::new(memory, 1));
        drop(self.to_pool.send(event));
    }

    /// The process writes something into its link that is no frame, which ends the link.
    pub(crate) fn break_link(&self) {
        let event = LinkEvent::Invalid("Bytes that are no frame".to_owned());
        drop(self.to_pool.send(event));
        self.server.close();
    }

    /// The process ends its link, but not itself.
    pub(crate) fn close_link(&self) {
        self.worker.close();
    }

    pub(crate) fn ready(&self) {
        self.say(&ready(WORKER_PROTOCOL_VERSION));
    }

    pub(crate) fn open_stream(&self) -> Box<dyn OutgoingStream> {
        self.worker.open_stream()
    }

    /// Hands over what reaches the process, instead of keeping it for [`Self::received`].
    pub(crate) fn listen(&self) -> LinkEvents {
        let (_, nothing) = mpsc::unbounded_channel();
        let mut events = self.from_server.lock().expect("no other test uses it");
        std::mem::replace(&mut *events, nothing)
    }

    pub(crate) fn keep_stream(&self, stream: Box<dyn IncomingStream>) {
        self.streams.push(stream);
    }

    pub(crate) fn take_stream(&self) -> Box<dyn IncomingStream> {
        self.streams
            .take()
            .pop()
            .expect("the server opened a stream")
    }

    /// What reached the process since the last call.
    pub(crate) fn received(&self) -> Vec<LinkEvent> {
        let mut events = self.from_server.lock().expect("no other test uses it");
        std::iter::from_fn(|| events.try_recv().ok()).collect()
    }

    /// The messages among them, as text.
    pub(crate) fn messages(&self) -> Vec<String> {
        let message = |event| match event {
            LinkEvent::Message(message, _) => Some(message.to_text()),
            _ => None,
        };
        self.received().into_iter().filter_map(message).collect()
    }

    pub(crate) fn exit(&self, status: ExitStatus) {
        let exit = self.exit.lock().expect("no other test uses it").take();
        if let Some(exit) = exit {
            drop(exit.send(status));
            self.server.close();
        }
    }
}

pub(crate) fn ready(version: u64) -> String {
    format!(r#"{{"type":"ready","protocolVersion":{version}}}"#)
}

impl MessageTransport for FakeProcess {
    fn send(&self, message: String) -> bool {
        let unread = self.unread_per_message.load(Ordering::SeqCst);
        self.unread_bytes.fetch_add(unread, Ordering::SeqCst);
        self.server.send(message)
    }

    fn waiting_bytes(&self) -> usize {
        self.unread_bytes.load(Ordering::SeqCst)
    }

    fn wait_until_sent(&self) -> bool {
        self.server.wait_until_sent()
    }

    fn open_stream(&self) -> Box<dyn OutgoingStream> {
        self.server.open_stream()
    }

    fn close(&self) {
        self.server.close();
        if self.obedient.load(Ordering::SeqCst) {
            self.exit(ExitStatus::Code(0));
        }
    }
}

impl ManagedProcess for FakeProcess {
    fn pid(&self) -> u32 {
        4242
    }

    fn kill(&self, signal: KillSignal) {
        self.signals.push(signal);
        let ends = match signal {
            KillSignal::Kill => !self.stuck.load(Ordering::SeqCst),
            KillSignal::Term => self.obedient.load(Ordering::SeqCst),
        };
        if ends {
            self.exit(ExitStatus::Signal("SIGKILL".to_owned()));
        }
    }
}

#[derive(Debug, Default, Clone)]
pub(crate) struct FakeLauncher {
    pub specs: Recording<ProcessSpec>,
    pub processes: Recording<Arc<FakeProcess>>,
}

impl ProcessLauncher for FakeLauncher {
    fn spawn(&self, spec: &ProcessSpec) -> Result<StartedProcess, DomainError> {
        let (process, events) = FakeProcess::start();
        self.specs.push(spec.clone());
        self.processes.push(Arc::clone(&process));
        Ok(StartedProcess { process, events })
    }
}

/// Asserts that an event looks like the pattern.
macro_rules! assert_event {
    ($event:expr, $pattern:pat $(if $guard:expr)?) => {
        match &$event {
            event => assert!(matches!(event, Some($pattern) $(if $guard)?), "{event:?}"),
        }
    };
}
pub(crate) use assert_event;
