//! When a crashed plugin host may start again, and when its plugin is disabled.

/// When a crashed plugin host may start again and when the plugin is disabled (brief 8.10): two
/// restarts, after 1 s and 5 s; the third failure within 10 minutes disables it (OQ-14 A). A failure is
/// a crash, a protocol error, or a call that hung until its timeout. Pure: the coordinator keeps the
/// history.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CrashPolicy {
    /// Delay before the n-th failure in the window may restart (the last entry repeats).
    pub backoff_ms: Vec<i64>,
    pub window_ms: i64,
    /// Failures within the window that disable the plugin.
    pub max_failures: usize,
}

impl Default for CrashPolicy {
    fn default() -> Self {
        Self {
            backoff_ms: vec![1_000, 5_000],
            window_ms: 10 * 60_000,
            max_failures: 3,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CrashVerdict {
    /// Failure times within the window, this one included.
    pub history: Vec<i64>,
    /// The host must not start before this time.
    pub retry_at: i64,
    /// The plugin must be disabled.
    pub disable: bool,
}

pub fn record_failure(history: &[i64], now: i64, policy: &CrashPolicy) -> CrashVerdict {
    let history = within_window(history, now, policy.window_ms);
    let step = history.len().min(policy.backoff_ms.len());
    let delay = step
        .checked_sub(1)
        .and_then(|step| policy.backoff_ms.get(step));
    CrashVerdict {
        retry_at: now + delay.copied().unwrap_or(0),
        disable: history.len() >= policy.max_failures,
        history,
    }
}

/// The times of `history` within the window that ends now, and now.
pub(super) fn within_window(history: &[i64], now: i64, window_ms: i64) -> Vec<i64> {
    let recent = history.iter().filter(|at| now - **at < window_ms);
    recent.copied().chain([now]).collect()
}
