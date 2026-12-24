//! Counterpart of `tooling/rust-codegen`: replays the vectors made with the TypeScript code.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::panic,
    reason = "a test reads files and fails with a panic"
)]

#[rustfmt::skip]
mod generated;
#[path = "../../../json/tests/vectors/calls.rs"]
mod calls;
#[path = "../../../json/tests/vectors/files.rs"]
mod files;
mod functions;
mod schemas;
