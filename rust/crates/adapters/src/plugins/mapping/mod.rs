//! Counterpart of `packages/adapters-node/src/plugins/runtime-mapping.ts`: core values to and from the
//! plugin runtime interface (ADR-0023).
//!
//! Every adapter that talks to plugin code maps here, so the rules exist once: paths are checked with
//! the domain rules, a plan's operations run as the plugin that proposed them, and domain errors
//! become runtime error codes.

mod actions;
mod errors;
mod forms;
mod paths;
mod plans;
mod reports;
mod requests;

pub use actions::from_runtime_action;
pub use errors::{from_runtime_error, invalid_answer, plugin_error, to_runtime_error};
pub use forms::from_form_schema;
pub use paths::{from_runtime_path, from_runtime_segment, to_runtime_path, to_runtime_segment};
pub use plans::from_runtime_plan;
pub use reports::from_runtime_report;
pub use requests::{
    from_runtime_kind, to_runtime_caller, to_runtime_column_entry, to_runtime_command_request,
};
