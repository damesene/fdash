//! Counterpart of `setup` in `packages/job-runtime/src/worker-runtime.test.ts`: the test plays the
//! supervisor of a worker that runs in a thread.

use std::sync::Arc;
use std::thread::{self, JoinHandle};

use fdash_adapters::vfs::FileCallWatch;
use fdash_application::ports::{
    BlockingRoots, IncomingStream, LinkEvent, LinkEvents, MessageTransport, OutgoingStream,
};
use fdash_application::testing::{
    FakeClock, InMemoryRootRegistry, InMemoryTransport, InMemoryVfs, test_path, transport_pair,
};
use fdash_contracts::{Contract as _, Json, Wire as _, WorkerRoot, WorkerToSupervisor};
use fdash_domain::DomainError;
use fdash_job_runtime::plugin_sandbox::PluginTools;
use fdash_job_runtime::worker_runtime::{
    PluginJobs, RootSource, WorkerExit, WorkerOptions, run_worker,
};

#[derive(Debug)]
pub(crate) struct Supervisor {
    pub(crate) media: Arc<InMemoryVfs>,
    link: InMemoryTransport,
    events: LinkEvents,
    /// Those that the worker opened before the last message.
    streams: Vec<Box<dyn IncomingStream>>,
    worker: JoinHandle<WorkerExit>,
}

/// Hands out the same roots whatever is asked for.
#[derive(Debug)]
struct FixedRoots(Arc<InMemoryRootRegistry>);

impl RootSource for FixedRoots {
    fn open(
        &self,
        _roots: &[WorkerRoot],
        _calls: Option<Arc<FileCallWatch>>,
    ) -> Result<Arc<dyn BlockingRoots>, DomainError> {
        Ok(Arc::clone(&self.0) as _)
    }
}

impl Supervisor {
    pub(crate) fn new() -> Self {
        let clock = Arc::new(FakeClock::new(1_000));
        let media = Arc::new(InMemoryVfs::new(&test_path("/media"), clock));
        media
            .seed_file("/a.txt", "aaaa")
            .seed_file("/b.txt", "bb")
            .seed_dir("/out");
        let registry = InMemoryRootRegistry::new([Arc::clone(&media)]);
        Self::with_roots(media, Arc::new(FixedRoots(Arc::new(registry))))
    }

    /// With plugins, on a root `media` that has these files.
    pub(crate) fn with_plugins(media: Arc<InMemoryVfs>, plugins: PluginTools) -> Self {
        let registry = InMemoryRootRegistry::new([Arc::clone(&media)]);
        let roots = Arc::new(FixedRoots(Arc::new(registry)));
        Self::with(media, roots, Some(Arc::new(plugins)))
    }

    /// `media` is only for the test to look at.
    pub(crate) fn with_roots(media: Arc<InMemoryVfs>, roots: Arc<dyn RootSource>) -> Self {
        Self::with(media, roots, None)
    }

    fn with(
        media: Arc<InMemoryVfs>,
        roots: Arc<dyn RootSource>,
        plugins: Option<Arc<dyn PluginJobs>>,
    ) -> Self {
        let [(link, events), (worker, worker_events)] = transport_pair();
        let options = WorkerOptions {
            clock: Arc::new(FakeClock::new(1_000)),
            roots,
            plugins,
        };
        let worker: Arc<dyn MessageTransport> = Arc::new(worker);
        Self {
            media,
            link,
            events,
            streams: Vec::new(),
            worker: thread::spawn(move || run_worker(&worker, worker_events, options)),
        }
    }

    pub(crate) fn send(&self, message: &str) {
        self.link.send(message.to_owned());
    }

    pub(crate) fn open_stream(&self) -> Box<dyn OutgoingStream> {
        self.link.open_stream()
    }

    /// The text on the last stream of the worker, `None` when it was aborted.
    pub(crate) fn streamed(&mut self) -> Option<String> {
        text_of(self.streams.pop().expect("the worker opened a stream"))
    }

    pub(crate) fn disconnect(&self) {
        self.link.close();
    }

    /// The next message, `None` once the worker closed the link. Lets steps about to begin go on, as the
    /// supervisor does once it has stored them.
    pub(crate) fn next(&mut self) -> Option<Json> {
        let message = loop {
            match self.events.blocking_recv()? {
                LinkEvent::Message(message, _) => break message,
                LinkEvent::Stream(stream) => self.streams.push(stream),
                _ => return None,
            }
        };
        let checked = WorkerToSupervisor::parse(message.clone()).expect("a valid message");
        if let WorkerToSupervisor::StepsIntended(intended) = &checked {
            let batch = intended.batch;
            self.send(&format!(r#"{{"type":"intentsRecorded","batch":{batch}}}"#));
        }
        assert_eq!(checked.to_json(), message);
        Some(message)
    }

    /// The messages up to the first of this type, which is the last of them.
    pub(crate) fn until(&mut self, message_type: &str) -> Vec<Json> {
        let mut messages = Vec::new();
        while let Some(message) = self.next() {
            let found = type_of(&message) == message_type;
            messages.push(message);
            if found {
                return messages;
            }
        }
        panic!("No {message_type} came, only {messages:?}");
    }

    /// Everything that still comes, and how the worker ended.
    pub(crate) fn end(mut self) -> (Vec<Json>, WorkerExit) {
        let messages = std::iter::from_fn(|| self.next()).collect();
        (messages, self.worker.join().expect("the worker ends"))
    }
}

/// All of a stream, `None` when it was aborted.
pub(crate) fn text_of(mut stream: Box<dyn IncomingStream>) -> Option<String> {
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next_blocking() {
        bytes.extend_from_slice(&chunk.ok()?);
    }
    Some(String::from_utf8(bytes).expect("text"))
}

pub(crate) fn type_of(message: &Json) -> String {
    let text = message.as_object().and_then(|message| message.get("type"));
    let text = text.and_then(Json::as_text).expect("a type");
    text.to_string_lossy().into_owned()
}

pub(crate) fn types_of(messages: &[Json]) -> Vec<String> {
    messages.iter().map(type_of).collect()
}

/// The value at a path of field names.
pub(crate) fn field<'a>(message: &'a Json, path: &[&str]) -> Option<&'a Json> {
    let mut value = message;
    for name in path {
        value = value.as_object()?.get(name)?;
    }
    Some(value)
}

pub(crate) fn text<'a>(message: &'a Json, path: &[&str]) -> Option<&'a str> {
    field(message, path)?.as_text()?.as_str()
}
