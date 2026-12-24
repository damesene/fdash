//! Counterpart of the property tests in `packages/domain/src/*.test.ts`.

#![expect(clippy::expect_used, reason = "a test fails with a panic")]

mod jobs;
mod names;
mod paths;
mod steps;
mod strategies;
mod versions;
