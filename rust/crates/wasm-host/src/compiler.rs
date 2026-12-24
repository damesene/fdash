//! No counterpart: compiles one component for this machine, in a process of its own (ADR-0042). jco does that
//! when a plugin is built, and V8 while it runs.

use std::hash::{Hash as _, Hasher};
use std::thread;

use bytes::Bytes;
use fdash_application::ports::{IncomingStream, LinkEvent, LinkEvents, MessageTransport};
use fdash_contracts::{
    CompileAnswer, CompileAnswerCompiled, CompileAnswerFailed, CompileRequest, Contract as _,
    Wire as _,
};
use fdash_os::process::lower_priority;
use tokio::sync::oneshot;

use crate::engine::engine;
use crate::host::{Ended, failed, runtime};
use crate::session::reason;

/// Bytes sent at a time.
const CHUNK: usize = 1 << 20;

/// Collects what is hashed.
struct Collector(Vec<u8>);

impl Hasher for Collector {
    fn write(&mut self, bytes: &[u8]) {
        self.0.extend_from_slice(bytes);
    }

    fn finish(&self) -> u64 {
        0
    }
}

/// What a compiled component depends on besides its source: the version of wasmtime and its settings. Part of
/// the name of its file. Fails when wasmtime does not run on this machine.
pub fn compatibility() -> Result<Vec<u8>, String> {
    let engine = engine().map_err(|error| format!("wasmtime does not start: {error:#}"))?;
    let mut collector = Collector(Vec::new());
    let settings = engine.precompile_compatibility_hash();
    settings.hash(&mut collector);
    Ok(collector.0)
}

/// Answers the core's one request and why the process may end: normally because the core has the answer and
/// closed the link. A core that is gone ends it at once, also in the middle of the work; the caller must end
/// the process then.
pub fn run_compiler(link: &dyn MessageTransport, events: LinkEvents) -> Ended {
    match runtime() {
        Ok(runtime) => runtime.block_on(serve(link, events)),
        Err(error) => failed(&error),
    }
}

async fn serve(link: &dyn MessageTransport, mut events: LinkEvents) -> Ended {
    let (request, component) = match requested(&mut events).await {
        Ok(requested) => requested,
        Err(ended) => return ended,
    };
    if request.background {
        lower_priority();
    }
    let answered = async {
        let compiled = compiled(component).await?;
        answer(link, compiled).await
    };
    let watched = async {
        loop {
            if let Some(ended) = end_of(events.recv().await) {
                return ended;
            }
        }
    };
    tokio::pin!(watched);
    tokio::select! {
        ended = &mut watched => ended,
        answered = answered => match answered {
            // The core closes the link when it has read everything.
            Ok(()) => watched.await,
            Err(ended) => ended,
        },
    }
}

/// The request with the stream it names, whichever comes first.
async fn requested(
    events: &mut LinkEvents,
) -> Result<(CompileRequest, Box<dyn IncomingStream>), Ended> {
    let (mut request, mut stream) = (None, None);
    loop {
        match events.recv().await {
            Some(LinkEvent::Message(message, _)) => {
                let message = CompileRequest::parse(message);
                request = Some(message.map_err(|_| broken("A message is not a request"))?);
            }
            Some(LinkEvent::Stream(arrived)) => stream = Some(arrived),
            event => {
                if let Some(ended) = end_of(event) {
                    return Err(ended);
                }
            }
        }
        match (request, stream) {
            (Some(request), Some(stream)) if request.stream == u64::from(stream.id()) => {
                return Ok((request, stream));
            }
            (Some(_), Some(_)) => return Err(broken("The request names another stream")),
            missing => (request, stream) = missing,
        }
    }
}

fn broken(problem: &str) -> Ended {
    Ended::BrokenLink(problem.to_owned())
}

fn end_of(event: Option<LinkEvent>) -> Option<Ended> {
    match event {
        Some(LinkEvent::Message(..) | LinkEvent::Stream(_)) => None,
        Some(LinkEvent::Invalid(problem)) => Some(Ended::BrokenLink(problem)),
        Some(LinkEvent::Disconnected | LinkEvent::Exited(_)) | None => Some(Ended::LinkClosed),
    }
}

/// Reads the component and compiles it on a thread, which leaves this one to watch the link.
async fn compiled(
    mut component: Box<dyn IncomingStream>,
) -> Result<Result<Vec<u8>, String>, Ended> {
    let mut bytes = Vec::new();
    while let Some(chunk) = component.next().await {
        let chunk = chunk.map_err(|error| broken(&format!("The component is cut off: {error}")))?;
        bytes.extend_from_slice(&chunk);
    }
    let (tell, compiled) = oneshot::channel();
    let work = move || {
        // Nobody listens when the link has ended before.
        let _heard = tell.send(compile(&bytes));
    };
    let started = thread::Builder::new().name("compiler".to_owned());
    started.spawn(work).map_err(|error| failed(&error))?;
    let panicked = |_| Ended::Failed("the compiler panicked".to_owned());
    compiled.await.map_err(panicked)
}

/// A component as machine code for this processor, for `fdash_os::compiled_plugin`.
fn compile(component: &[u8]) -> Result<Vec<u8>, String> {
    let engine = engine().map_err(|error| format!("wasmtime does not start: {error:#}"))?;
    let compiled = engine.precompile_component(component);
    compiled.map_err(|error| format!("The file is not a valid WebAssembly component: {error:#}"))
}

async fn answer(
    link: &dyn MessageTransport,
    compiled: Result<Vec<u8>, String>,
) -> Result<(), Ended> {
    let compiled = match compiled {
        Ok(compiled) => Bytes::from(compiled),
        Err(why) => {
            let reason = reason(&why);
            link.send(CompileAnswer::Failed(CompileAnswerFailed { reason }).to_json_text());
            return Ok(());
        }
    };
    let mut stream = link.open_stream();
    let named = CompileAnswerCompiled {
        stream: stream.id().into(),
    };
    link.send(CompileAnswer::Compiled(named).to_json_text());
    let mut rest = compiled;
    while !rest.is_empty() {
        let chunk = rest.split_to(rest.len().min(CHUNK));
        stream.write(chunk).await.map_err(|_| Ended::LinkClosed)?;
    }
    stream.end().await.map_err(|_| Ended::LinkClosed)
}
