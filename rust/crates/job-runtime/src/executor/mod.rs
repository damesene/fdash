//! Executes a plan on the files of its roots.

mod byte_readers;
mod conflict_resolver;
mod done_steps;
mod earlier_attempts;
mod edit_content;
mod edit_file;
mod execution_state;
mod file_copy;
mod finish_resumed;
mod folder_markers;
mod folder_views;
mod found_items;
mod into_itself;
mod item_steps;
mod kept_sources;
mod later_changes;
mod plan_executor;
mod plugin_operation;
mod plugin_output;
mod progress_tracker;
mod replace_file;
mod resumed_step;
mod same_contents;
mod scanner;
mod simple_operations;
mod step_window;
mod target_names;
mod temporary_file;
mod transfer;
mod transfer_folder;
mod transfer_item;
mod types;
mod write_file;

pub use plan_executor::execute_plan;
pub(crate) use progress_tracker::ProgressTracker;
pub use types::{
    ConflictAnswer, ExecutionInput, ExecutionOutcome, ExecutionReporter, ExecutionStatus,
    InputTotals, Mounts, OperationIo, OutputSink, PluginOperationRunner, RecordedSteps,
    WhenCancelled,
};
