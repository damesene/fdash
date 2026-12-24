//! Counterpart of `packages/application/src/ports/index.ts`.

mod message_transport;
mod process_launcher;

pub use message_transport::{
    IncomingStream, LinkClosed, LinkEvent, LinkEvents, MessageTransport, OutgoingStream,
    StreamError,
};
pub use process_launcher::{
    ExitStatus, KillSignal, ManagedProcess, ProcessLauncher, ProcessPermissions, ProcessSpec,
    Program, StartedProcess,
};
