//! Counterpart of `packages/application/src/plugins/crash-policy.test.ts` (brief 8.10).

use fdash_application::plugins::{CrashPolicy, CrashVerdict, record_failure};
use proptest::prelude::*;

const MINUTE: i64 = 60_000;

#[test]
fn backs_off_and_disables_at_the_third_failure_within_ten_minutes() {
    let policy = CrashPolicy::default();
    let first = record_failure(&[], 0, &policy);
    let expected = |history: &[i64], retry_at, disable| CrashVerdict {
        history: history.to_vec(),
        retry_at,
        disable,
    };
    assert_eq!(first, expected(&[0], 1_000, false));
    let second = record_failure(&first.history, MINUTE, &policy);
    assert_eq!(second, expected(&[0, MINUTE], MINUTE + 5_000, false));
    let third = record_failure(&second.history, 2 * MINUTE, &policy);
    assert!(third.disable);
    assert_eq!(third.retry_at, 2 * MINUTE + 5_000);
}

#[test]
fn forgets_failures_older_than_the_window() {
    let now = 10 * MINUTE + MINUTE / 2;
    let verdict = record_failure(&[0, MINUTE], now, &CrashPolicy::default());
    let expected = CrashVerdict {
        history: vec![MINUTE, now],
        retry_at: now + 5_000,
        disable: false,
    };
    assert_eq!(verdict, expected);
}

proptest! {
    #[test]
    fn never_waits_longer_than_the_last_step_and_disables_from_the_limit_on(
        mut times in prop::collection::vec(0..=10 * MINUTE, 0..=8),
    ) {
        times.sort_unstable();
        let mut history = Vec::new();
        for now in times {
            let verdict = record_failure(&history, now, &CrashPolicy::default());
            prop_assert!(verdict.retry_at - now <= 5_000);
            prop_assert_eq!(verdict.disable, verdict.history.len() >= 3);
            history = verdict.history;
        }
    }
}
