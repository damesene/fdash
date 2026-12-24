//! Counterpart of `packages/application/src/plugins/*.test.ts`; one module for each file.
#![expect(
    clippy::unwrap_used,
    reason = "a test ends where its own setup is wrong"
)]

mod plugins {
    pub(crate) mod check_manifest;
    pub(crate) mod crash_policy;
    pub(crate) mod host_coordinator;
    pub(crate) mod manager;
    pub(crate) mod memory_recycling;
    pub(crate) mod setup;
    pub(crate) mod shutdown;
    pub(crate) mod stop_inside_a_call;
    pub(crate) mod store;
    pub(crate) mod task_jobs;
    pub(crate) mod tasks;
}
