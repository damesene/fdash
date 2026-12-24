//! No counterpart: in Node a synchronous call that hangs stops the heartbeat by itself (ADR-0040, 2).

use std::sync::atomic::{AtomicU64, Ordering};

/// The file calls of a job that must not hang. The thread that makes them marks where each begins and
/// ends, the thread of the heartbeat looks whether one has been running since its last look.
#[derive(Debug, Default)]
pub struct FileCallWatch {
    /// Odd while a call runs, and another number for each.
    marks: AtomicU64,
}

impl FileCallWatch {
    /// The call that runs now, as a number that no other call has.
    pub fn running(&self) -> Option<u64> {
        let mark = self.marks.load(Ordering::Relaxed);
        (mark % 2 == 1).then_some(mark)
    }

    /// Makes a call that has to end soon. Only one thread may do so.
    pub fn watched<T>(&self, call: impl FnOnce() -> T) -> T {
        let _running = Running::begin(&self.marks);
        call()
    }
}

/// Ends the mark also when the call panics.
struct Running<'a>(&'a AtomicU64);

impl<'a> Running<'a> {
    fn begin(marks: &'a AtomicU64) -> Self {
        marks.fetch_add(1, Ordering::Relaxed);
        Self(marks)
    }
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.0.fetch_add(1, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use std::panic::{AssertUnwindSafe, catch_unwind};

    use super::FileCallWatch;

    #[test]
    fn a_running_call_has_a_number_of_its_own() {
        let watch = FileCallWatch::default();
        assert_eq!(watch.running(), None);
        let first = watch.watched(|| watch.running());
        let second = watch.watched(|| watch.running());
        assert!(first.is_some() && second.is_some() && first != second);
        assert_eq!(watch.running(), None);
    }

    #[test]
    fn a_call_that_panics_has_ended() {
        let watch = FileCallWatch::default();
        let call = || watch.watched(|| panic!("Simulated"));
        assert!(catch_unwind(AssertUnwindSafe(call)).is_err());
        assert_eq!(watch.running(), None);
    }
}
