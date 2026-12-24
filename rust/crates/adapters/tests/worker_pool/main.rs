//! Counterpart of `fork-worker-pool.process.test.ts` and `announced-partials.test.ts` in
//! `packages/adapters-node/src/process`: the pool with workers that the test plays, on a clock that the
//! test moves, and with real processes.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    reason = "a test starts processes and fails with a panic"
)]

mod cleanup;
mod harness;
mod partial_files;
mod plugin_jobs;
mod real_processes;
mod stopping;
mod supervision;
