//! Counterpart of `tooling/rust-codegen/src/vectors/domain`: replays what the TypeScript domain answers.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::panic,
    reason = "a test reads files and fails with a panic"
)]

#[path = "../../../json/tests/vectors/calls.rs"]
mod calls;
#[path = "../../../json/tests/vectors/files.rs"]
mod files;

mod jobs;
mod names;
mod paths;
mod plans;
mod plugins;
mod read;
mod read_job;
mod shared_values;
mod steps;
mod transfers;
mod write;
mod write_job;
