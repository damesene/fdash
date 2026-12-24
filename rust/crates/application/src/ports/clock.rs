//! Counterpart of `packages/application/src/ports/clock.ts`.

use std::fmt;

/// The current time. Injected everywhere so tests are deterministic.
pub trait Clock: fmt::Debug + Send + Sync {
    /// Milliseconds since the Unix epoch.
    fn now(&self) -> i64;
}
