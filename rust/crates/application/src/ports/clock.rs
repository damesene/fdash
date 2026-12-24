//! Counterpart of `packages/application/src/ports/clock.ts`.

use std::fmt;

/// The current time. Injected everywhere so tests are deterministic.
pub trait Clock: fmt::Debug + Send + Sync {
    /// Milliseconds since the Unix epoch, for times that are stored, signed or shown. The system may set
    /// this clock forward or back at any moment.
    fn now(&self) -> i64;

    /// Milliseconds since some moment before the first reading in this process, on a clock that nobody
    /// sets: for waits and limits. Means nothing in another process.
    fn elapsed(&self) -> i64;
}
