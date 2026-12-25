//! Replays the vectors of how JavaScript reads and writes JSON (made by `tooling/rust-codegen`).

#![expect(
    clippy::disallowed_methods,
    clippy::panic,
    reason = "a test reads files and fails with a panic"
)]

mod files;
mod json;
