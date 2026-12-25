//! Replays the vectors of the contracts (made by `tooling/rust-codegen`).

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
