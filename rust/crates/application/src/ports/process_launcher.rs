//! Counterpart of `packages/application/src/ports/process-launcher.ts`.

use std::fmt;
use std::sync::Arc;

use fdash_domain::DomainError;

use super::{LinkEvents, MessageTransport};

/// What a process under Node's permission model may do. Locations are opaque texts chosen by the
/// adapter that builds the spec.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProcessPermissions {
    pub fs_read: Vec<String>,
    pub fs_write: Vec<String>,
    pub allow_network: bool,
    pub allow_child_process: bool,
    pub allow_workers: bool,
}

/// What a process runs. Both speak the same link.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Program {
    /// A module run by Node.
    Node {
        entry: String,
        /// Extra runtime flags.
        runtime_args: Vec<String>,
        permissions: Option<ProcessPermissions>,
    },
    /// An executable, for example fdash itself as a worker.
    Executable(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcessSpec {
    pub program: Program,
    pub args: Vec<String>,
    /// Environment of the child. The parent's environment is not inherited unless passed.
    pub env: Vec<(String, String)>,
    /// Keeps the child in the parent's process group instead of a new one, so signalling the
    /// parent's group ends it too: a plugin sandbox of a job worker dies with its worker (ADR-0024).
    /// `kill` then signals the child alone.
    pub same_group: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExitStatus {
    Code(i64),
    /// The name of the signal, for example `SIGKILL`.
    Signal(String),
    /// The system could not tell.
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KillSignal {
    Term,
    Kill,
}

/// A child process in its own process group (unless `same_group`) and the link to it. `close` ends
/// the link; a well-behaved child exits when that happens.
pub trait ManagedProcess: MessageTransport {
    fn pid(&self) -> u32;

    /// Signals the whole process group. Does nothing once the process has ended.
    fn kill(&self, signal: KillSignal);
}

#[derive(Debug)]
pub struct StartedProcess {
    pub process: Arc<dyn ManagedProcess>,
    pub events: LinkEvents,
}

/// Starts child processes with a link in their own process group, so that the whole group can be
/// killed. Hides POSIX versus Windows differences.
pub trait ProcessLauncher: fmt::Debug + Send + Sync {
    /// Returns when the system has made the process. Fails when it cannot.
    fn spawn(&self, spec: &ProcessSpec) -> Result<StartedProcess, DomainError>;
}
