//! Counterpart of `fake-clock.ts` and `sequential-id-generator.ts`.

use std::sync::atomic::{AtomicI64, AtomicU32, Ordering};

use crate::ports::{Clock, IdGenerator};

/// A clock that only moves when told to.
#[derive(Debug)]
pub struct FakeClock(AtomicI64);

impl FakeClock {
    pub const fn new(start: i64) -> Self {
        Self(AtomicI64::new(start))
    }

    pub fn advance(&self, ms: i64) {
        self.0.fetch_add(ms, Ordering::SeqCst);
    }

    pub fn set(&self, ms: i64) {
        self.0.store(ms, Ordering::SeqCst);
    }
}

impl Default for FakeClock {
    /// Starts at 2026-01-01T00:00:00Z.
    fn default() -> Self {
        Self::new(1_767_225_600_000)
    }
}

impl Clock for FakeClock {
    fn now(&self) -> i64 {
        self.0.load(Ordering::SeqCst)
    }
}

/// Deterministic ids `<prefix>-000001`, `<prefix>-000002`, ... (sortable like `UUIDv7`).
#[derive(Debug)]
pub struct SequentialIds {
    prefix: &'static str,
    last: AtomicU32,
}

impl SequentialIds {
    pub const fn new(prefix: &'static str) -> Self {
        let last = AtomicU32::new(0);
        Self { prefix, last }
    }
}

impl IdGenerator for SequentialIds {
    fn next(&self) -> String {
        let number = self.last.fetch_add(1, Ordering::SeqCst) + 1;
        format!("{}-{number:06}", self.prefix)
    }
}
