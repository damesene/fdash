//! Counterpart of `packages/adapters-node/src/process`.

mod child_environment;
mod credited_link;
mod incoming_streams;
mod internal_message;
mod message_queue;
mod node_program;
mod orphan_workers;
mod outgoing_stream;
mod parent_transport;
mod partial_files;
mod process_launcher;
mod signal_name;
mod stream_transport;
mod worker_pool;

pub use child_environment::child_environment;
pub use credited_link::CreditedLink;
pub use incoming_streams::UnreadLimit;
pub use node_program::permission_args;
pub use orphan_workers::{OrphanWorkers, RunningOrphans};
pub use parent_transport::{ParentTransport, connect_to_parent, connect_to_parent_with};
pub use partial_files::{
    MAX_SEARCHED_ENTRIES, PartialFilePlace, RemovedPartials, partial_file_places,
    remove_exact_partial_files, remove_partial_files,
};
pub use process_launcher::ChildProcessLauncher;
pub use worker_pool::{
    ProcessWorkerPool, SandboxHello, WORKER_JOB_ARG, WorkerLimits, WorkerPluginOptions,
    WorkerPoolOptions, WorkerRoots, heartbeat_interval_for,
};
