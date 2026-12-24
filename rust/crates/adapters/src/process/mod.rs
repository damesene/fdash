//! Counterpart of `packages/adapters-node/src/process`.

mod child_environment;
mod incoming_streams;
mod node_program;
mod outgoing_stream;
mod parent_transport;
mod process_launcher;
mod signal_name;
mod stream_transport;

pub use child_environment::child_environment;
pub use node_program::permission_args;
pub use parent_transport::{ParentTransport, connect_to_parent};
pub use process_launcher::ChildProcessLauncher;
