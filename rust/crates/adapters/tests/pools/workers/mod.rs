//! Counterpart of `fork-worker-pool.process.test.ts` and `announced-partials.test.ts` in
//! `packages/adapters-node/src/process`: the pool with workers that the test plays, on a clock that the
//! test moves, and with real processes.

mod cleanup;
mod harness;
mod log_flood;
mod partial_files;
mod plugin_jobs;
mod real_processes;
mod stopping;
mod supervision;
