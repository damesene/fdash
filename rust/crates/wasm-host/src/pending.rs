//! No counterpart: what the calls of a plugin take in this process while they wait. In Node it is in the heap of the
//! plugin.

use std::sync::atomic::{AtomicUsize, Ordering};

use wasmtime::component::Val;
use wasmtime::{Result, ensure};

/// How much the values of one call may take, or those of an answer, as wasmtime counts them: a plan of 50,000 moves
/// between folders eight deep needs up to 160 MB of it, and the link refuses its message before (ADR-0040, 19).
pub(crate) const MAX_CALL_BYTES: usize = 256 << 20;
/// How much it may pass in all calls that wait at one time.
const MAX_WAITING_BYTES: usize = 64 << 20;

/// The parameters of a call are copied out of the plugin's memory and kept until it is answered, and a plugin need
/// not wait for one call before the next: its own memory limit bounds none of this.
#[derive(Debug, Default)]
pub(crate) struct PendingCalls(AtomicUsize);

/// Counts until it is dropped.
#[derive(Debug)]
pub(crate) struct Counted<'calls> {
    calls: &'calls PendingCalls,
    bytes: usize,
}

impl PendingCalls {
    /// Counts the parameters of a call. An error is a trap.
    pub(crate) fn count(&self, bytes: usize) -> Result<Counted<'_>> {
        let before = self.0.fetch_add(bytes, Ordering::Relaxed);
        let counted = Counted { calls: self, bytes };
        ensure!(
            before.saturating_add(bytes) <= MAX_WAITING_BYTES,
            "the plugin has more than {} MB in calls that are not answered yet",
            MAX_WAITING_BYTES >> 20
        );
        Ok(counted)
    }
}

impl Drop for Counted<'_> {
    fn drop(&mut self) {
        self.calls.0.fetch_sub(self.bytes, Ordering::Relaxed);
    }
}

/// What values take in this process.
pub(crate) fn weight(values: &[Val]) -> usize {
    values.iter().map(weight_of).sum()
}

fn weight_of(value: &Val) -> usize {
    let inner = match value {
        Val::String(text) | Val::Enum(text) => text.len(),
        Val::List(values) | Val::Tuple(values) => weight(values),
        Val::Record(fields) => {
            let fields = fields.iter();
            fields
                .map(|(name, value)| size_of::<String>() + name.len() + weight_of(value))
                .sum()
        }
        Val::Variant(name, value) => name.len() + weight_of_box(value.as_deref()),
        Val::Option(value) | Val::Result(Ok(value) | Err(value)) => weight_of_box(value.as_deref()),
        Val::Flags(names) => {
            let names = names.iter();
            names.map(|name| size_of::<String>() + name.len()).sum()
        }
        _ => 0,
    };
    size_of::<Val>() + inner
}

fn weight_of_box(value: Option<&Val>) -> usize {
    value.map_or(0, weight_of)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_the_calls_that_wait() {
        let calls = PendingCalls::default();
        let first = calls.count(MAX_WAITING_BYTES - 1).unwrap();
        let _second = calls.count(1).unwrap();
        assert!(calls.count(1).is_err());
        assert!(calls.count(1).is_err(), "a refused call does not stay");
        drop(first);
        assert!(calls.count(MAX_WAITING_BYTES - 1).is_ok());
        assert!(calls.count(usize::MAX).is_err());
    }

    #[test]
    fn values_take_more_than_their_text() {
        let texts = Val::List(vec![Val::String(String::new()); 1_000]);
        assert!(weight(&[texts]) >= 1_000 * size_of::<Val>());
        let nested = Val::Option(Some(Box::new(Val::String("x".repeat(100)))));
        assert_eq!(weight(&[nested]), 2 * size_of::<Val>() + 100);
    }
}
