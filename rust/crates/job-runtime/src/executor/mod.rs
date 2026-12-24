//! Counterpart of `packages/job-runtime/src/executor`. Written by package A.

mod plan_executor;
mod progress_tracker;
mod types;

pub use plan_executor::execute_plan;
pub(crate) use progress_tracker::ProgressTracker;
pub use types::{
    ConflictAnswer, ExecutionInput, ExecutionOutcome, ExecutionReporter, ExecutionStatus,
    InputTotals, Mounts, OperationIo, OutputSink, PluginOperationRunner, RecordedSteps,
};
