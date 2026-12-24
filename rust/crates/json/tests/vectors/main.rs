//! Counterpart of `tooling/rust-codegen`: replays how JavaScript reads and writes JSON.

#![expect(
    clippy::disallowed_methods,
    clippy::panic,
    reason = "a test reads files and fails with a panic"
)]

mod files;
mod json;
