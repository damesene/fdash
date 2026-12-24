//! The pools of job workers and of plugin hosts, with processes that the test plays and with real ones.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::panic,
    reason = "a test starts processes and fails with a panic"
)]

mod compiled_plugins;
mod fake_compiler;
mod fake_process;
#[path = "../support/node_build.rs"]
mod node_build;
mod plugin_hosts;
mod workers;
