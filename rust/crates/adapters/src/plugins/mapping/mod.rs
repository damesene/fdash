//! Counterpart of `packages/adapters-node/src/plugins/runtime-mapping.ts`: core values to and from the
//! plugin runtime interface (ADR-0023).
//!
//! Every adapter that talks to plugin code maps here, so the rules exist once: paths are checked with
//! the domain rules, a plan's operations run as the plugin that proposed them, and domain errors
//! become runtime error codes.

mod errors;
mod paths;
mod plans;
mod reports;

pub(crate) use errors::to_runtime_error;
pub(crate) use plans::from_runtime_plan;
pub(crate) use reports::from_runtime_report;
