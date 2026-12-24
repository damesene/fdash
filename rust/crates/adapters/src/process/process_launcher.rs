//! Counterpart of `packages/adapters-node/src/process/fork-process-launcher.ts`.

use std::ffi::OsString;
use std::io;
use std::sync::Arc;
use std::thread;

use fdash_application::ports::{
    ExitStatus, KillSignal, ManagedProcess, MessageTransport, OutgoingStream, ProcessLauncher,
    ProcessSpec, Program, StartedProcess,
};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_os::process::{self, Child, ChildSpec, Signal};

use super::child_environment::child_environment;
use super::node_program::node_args;
use super::signal_name::signal_name;
use super::stream_transport::{Peer, StreamTransport};

const WAITER_STACK_BYTES: usize = 128 * 1024;

/// Starts Node modules and executables and connects them through their stdin and stdout (ADR-0014).
/// On Linux a child gets a new process group, so that the whole group can be signalled; on Windows it
/// gets a job object, which also ends it with this process. Elsewhere children are not tied to the
/// parent's life by the system; they must exit when the link disconnects.
#[derive(Debug)]
pub struct ChildProcessLauncher {
    node: OsString,
    system_env: Vec<(OsString, OsString)>,
}

impl ChildProcessLauncher {
    /// `node` runs the modules: a path, or a name to look up. `system_env` is this process's
    /// environment, from which Windows children get the system's own variables.
    pub fn new(node: OsString, system_env: Vec<(OsString, OsString)>) -> Self {
        Self { node, system_env }
    }

    fn child_spec(&self, spec: &ProcessSpec) -> ChildSpec {
        let (program, args) = match &spec.program {
            Program::Node {
                entry,
                runtime_args,
                permissions,
            } => {
                let args = node_args(entry, runtime_args, permissions.as_ref(), &spec.args);
                (self.node.clone(), args)
            }
            Program::Executable(path) => {
                let args = spec.args.iter().map(OsString::from).collect();
                (OsString::from(path), args)
            }
        };
        ChildSpec {
            program,
            args,
            env: child_environment(&spec.env, cfg!(windows), &self.system_env),
            same_group: spec.same_group,
        }
    }
}

impl ProcessLauncher for ChildProcessLauncher {
    fn spawn(&self, spec: &ProcessSpec) -> Result<StartedProcess, DomainError> {
        start(&self.child_spec(spec)).map_err(|error| {
            DomainError::new(DomainErrorCode::IoError, "The process could not be started")
                .with_details([("reason", error.kind().to_string().into())])
        })
    }
}

fn start(spec: &ChildSpec) -> io::Result<StartedProcess> {
    let (child, ends) = process::spawn(spec)?;
    let child = Arc::new(child);
    let connected = StreamTransport::start(ends, Peer::Child).and_then(|(transport, events)| {
        let transport = Arc::new(transport);
        let (waited, told) = (Arc::clone(&child), Arc::clone(&transport));
        thread::Builder::new()
            .name("process-exit".to_owned())
            .stack_size(WAITER_STACK_BYTES)
            .spawn(move || told.peer_exited(exit_status(&waited.wait())))?;
        Ok((transport, events))
    });
    match connected {
        Ok((transport, events)) => Ok(StartedProcess {
            process: Arc::new(ChildProcess { child, transport }),
            events,
        }),
        Err(error) => {
            // Without its link the process is of no use, and nobody would wait for it.
            let _gone = child.kill(Signal::Kill);
            let _status = child.wait();
            Err(error)
        }
    }
}

fn exit_status(ended: &io::Result<process::ExitStatus>) -> ExitStatus {
    match ended {
        Ok(process::ExitStatus::Code(code)) => ExitStatus::Code(*code),
        Ok(process::ExitStatus::Signal(number)) => ExitStatus::Signal(signal_name(*number)),
        Err(_) => ExitStatus::Unknown,
    }
}

#[derive(Debug)]
struct ChildProcess {
    child: Arc<Child>,
    transport: Arc<StreamTransport>,
}

impl MessageTransport for ChildProcess {
    fn send(&self, message: String) -> bool {
        self.transport.send(message)
    }

    fn waiting_bytes(&self) -> usize {
        self.transport.waiting_bytes()
    }

    fn wait_until_sent(&self) -> bool {
        self.transport.wait_until_sent()
    }

    fn open_stream(&self) -> Box<dyn OutgoingStream> {
        self.transport.open_stream()
    }

    fn close(&self) {
        self.transport.close();
    }
}

impl ManagedProcess for ChildProcess {
    fn pid(&self) -> u32 {
        self.child.pid()
    }

    fn kill(&self, signal: KillSignal) {
        // It fails only for a process that is not ours, which cannot be: it was started here.
        let _failed = self.child.kill(match signal {
            KillSignal::Term => Signal::Term,
            KillSignal::Kill => Signal::Kill,
        });
    }
}
