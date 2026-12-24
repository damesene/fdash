//! No counterpart: the core's side of the process that compiles a WebAssembly plugin (ADR-0042).

use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use fdash_application::ports::{
    ExitStatus, IncomingStream, KillSignal, LinkEvent, LinkEvents, ManagedProcess, ProcessLauncher,
    ProcessSpec, Program, StartedProcess,
};
use fdash_contracts::{CompileAnswer, CompileRequest, Contract as _, Wire as _};
use fdash_os::compiled_plugin::SEAL_BYTES;
use tokio::time::timeout;

use super::compiled_plugins::CompileFailure::{self, Component, Machine};

/// The argument that makes the core's executable a compiler.
pub const COMPILER_ARGUMENT: &str = "--fdash-compile-plugin";

/// Ample for a large plugin on a slow machine; a component that keeps the compiler longer does not run.
const COMPILE_LIMIT: Duration = Duration::from_mins(5);
/// More machine code than this is not taken. The largest plugin of fdash needs about a tenth.
const MAX_COMPILED_BYTES: usize = 256 << 20;
/// Bytes sent at a time.
const CHUNK: usize = 1 << 20;

/// Kills the process when nobody waits for it any more: it has nothing to finish.
struct Ending(Arc<dyn ManagedProcess>);

impl Drop for Ending {
    fn drop(&mut self) {
        self.0.kill(KillSignal::Kill);
    }
}

/// Compiles a component in a process of its own, which gets it over its link and has no other input. Before the
/// compiled bytes there is room for their seal.
pub(super) async fn compile(
    launcher: &dyn ProcessLauncher,
    executable: &str,
    component: Bytes,
    background: bool,
) -> Result<Vec<u8>, CompileFailure> {
    let started = launcher.spawn(&ProcessSpec {
        program: Program::Executable(executable.to_owned()),
        args: vec![COMPILER_ARGUMENT.to_owned()],
        env: Vec::new(),
        same_group: false,
    });
    let StartedProcess { process, events } = started.map_err(|error| {
        Machine(format!(
            "The compiler could not be started: {}",
            error.message
        ))
    })?;
    let _ending = Ending(Arc::clone(&process));
    let answer = async {
        ask(&*process, component, background).await;
        answer(events).await
    };
    let in_time = timeout(COMPILE_LIMIT, answer).await;
    in_time.unwrap_or_else(|_| {
        let why = "The compiler did not finish in time".to_owned();
        // In the background other programs come first, so the machine may have been busy.
        Err(if background {
            Machine(why)
        } else {
            Component(why)
        })
    })
}

/// Fails only with the link; then the answer says how the process ended.
async fn ask(process: &dyn ManagedProcess, mut component: Bytes, background: bool) {
    let mut stream = process.open_stream();
    let request = CompileRequest {
        stream: stream.id().into(),
        background,
    };
    process.send(request.to_json_text());
    while !component.is_empty() {
        let chunk = component.split_to(component.len().min(CHUNK));
        if stream.write(chunk).await.is_err() {
            return;
        }
    }
    let _closed = stream.end().await;
}

async fn answer(mut events: LinkEvents) -> Result<Vec<u8>, CompileFailure> {
    let (mut named, mut stream) = (None, None);
    loop {
        match events.recv().await {
            Some(LinkEvent::Message(message, ..)) => match CompileAnswer::parse(message) {
                Ok(CompileAnswer::Compiled(compiled)) => named = Some(compiled.stream),
                Ok(CompileAnswer::Failed(failed)) => {
                    return Err(Component(failed.reason.to_string_lossy().into_owned()));
                }
                Err(_) => return Err(Machine("The compiler answered something else".to_owned())),
            },
            Some(LinkEvent::Stream(arrived)) => stream = Some(arrived),
            Some(LinkEvent::Invalid(problem)) => {
                return Err(Machine(format!("The compiler broke its link: {problem}")));
            }
            // How it ended follows.
            Some(LinkEvent::Disconnected) => {}
            Some(LinkEvent::Exited(status)) => return Err(ended(&status)),
            None => return Err(ended(&ExitStatus::Unknown)),
        }
        if let Some(stream) = stream.take_if(|stream| named == Some(stream.id().into())) {
            return read(stream).await;
        }
    }
}

fn ended(status: &ExitStatus) -> CompileFailure {
    let how = match status {
        ExitStatus::Code(code) => format!("exit code {code}"),
        ExitStatus::Signal(signal) => signal.clone(),
        ExitStatus::Unknown => "for an unknown reason".to_owned(),
    };
    Machine(format!("The compiler crashed ({how})"))
}

async fn read(mut stream: Box<dyn IncomingStream>) -> Result<Vec<u8>, CompileFailure> {
    let mut compiled = vec![0; SEAL_BYTES];
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| Machine(format!("The compiler crashed ({error})")))?;
        if compiled.len() + chunk.len() > MAX_COMPILED_BYTES {
            return Err(Component("The compiled plugin is too large".to_owned()));
        }
        compiled.extend_from_slice(&chunk);
    }
    Ok(compiled)
}
