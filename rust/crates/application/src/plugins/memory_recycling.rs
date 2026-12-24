//! Counterpart of `packages/application/src/plugins/memory-recycling.ts`.
//!
//! When a plugin host is started afresh because of its memory (ADR-0034 follow-up d): after its calls,
//! a host whose resident set is above the limit is recycled between calls, never during one; a
//! WebAssembly codec's linear memory never shrinks, and a plugin that leaks would otherwise grow until
//! the machine runs out. Recycling is not a failure. A host that keeps exceeding (this many recycles
//! within the crash policy's window) is reported once per streak. Pure: the coordinator keeps the
//! history.

use super::crash_policy::within_window;

/// Recycles within the window that make a host one that keeps exceeding its limit.
const REPEATED_RECYCLES: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct RecycleVerdict {
    /// Recycle times within the window, this one included; emptied once reported, so the next report
    /// needs a new streak.
    pub(super) history: Vec<i64>,
    /// How many recycles the window held when this one completed a streak to report.
    pub(super) streak: Option<usize>,
}

pub(super) fn record_recycle(history: &[i64], now: i64, window_ms: i64) -> RecycleVerdict {
    let history = within_window(history, now, window_ms);
    if history.len() < REPEATED_RECYCLES {
        let streak = None;
        return RecycleVerdict { history, streak };
    }
    RecycleVerdict {
        history: Vec::new(),
        streak: Some(history.len()),
    }
}
