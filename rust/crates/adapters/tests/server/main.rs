//! Counterpart of the tests of `storage`, `plugins/json-*`, `plans` and `persistence` in
//! `packages/adapters-node/src`: the state that only the server process keeps.

#![expect(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test prepares files and ends where its setup is wrong"
)]

mod folder;
mod job_columns;
mod job_database;
mod job_repository;
mod memory_plan_store;
mod node_state;
mod plugin_data;
mod plugin_settings;
mod plugin_state;
mod timing;
mod user_data;
mod user_settings;

fn run<T>(case: impl Future<Output = T>) -> T {
    let runtime = tokio::runtime::Builder::new_current_thread().build();
    runtime.unwrap().block_on(case)
}
