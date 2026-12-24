//! Counterpart of `packages/adapters-node/src/system/system-clock.ts`.

use std::time::{SystemTime, UNIX_EPOCH};

use fdash_application::ports::Clock;

#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> i64 {
        #[expect(clippy::disallowed_methods, reason = "implements the Clock port")]
        let now = SystemTime::now();
        // A clock before 1970 is a broken one; the epoch is as good as any other answer.
        let since_epoch = now.duration_since(UNIX_EPOCH).unwrap_or_default();
        i64::try_from(since_epoch.as_millis()).unwrap_or(i64::MAX)
    }
}
