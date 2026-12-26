//! Child processes, the links to them, and the workers of jobs.

mod child_environment;
mod credited_link;
mod incoming_streams;
mod link_memory;
mod link_reader;
mod link_writer;
mod node_program;
mod orphan_workers;
mod outgoing_stream;
mod parent_transport;
mod partial_files;
mod process_launcher;
mod signal_name;
mod stream_transport;
mod stream_window;
mod worker_pool;

pub use child_environment::child_environment;
pub use credited_link::CreditedLink;
pub use node_program::permission_args;
pub use orphan_workers::{OrphanWorkers, RunningOrphans};
pub use parent_transport::{ParentTransport, connect_to_parent};
pub use partial_files::{
    MAX_SEARCHED_ENTRIES, PartialFilePlace, RemovedPartials, partial_file_places,
    remove_exact_partial_files, remove_partial_files,
};
pub use process_launcher::ChildProcessLauncher;
pub use worker_pool::{
    CLEANUP_ID, ProcessTextScanner, ProcessWorkerPool, SandboxHello, WORKER_JOB_ARG, WorkerLimits,
    WorkerPluginOptions, WorkerPoolOptions, WorkerRoots, heartbeat_interval_for,
};
