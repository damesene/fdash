//! No counterpart: decides which calls to a root the heartbeat of a job watches (ADR-0040, 2).

use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Instant;

use super::FileCallWatch;
use super::awake_disk::{AwakeDisk, DiskUse};

/// Watches the calls to one root, except those that may have to wait until its disk is awake: that takes
/// longer than the supervisor waits.
#[derive(Debug)]
pub(super) struct WatchedRoot {
    watch: Arc<FileCallWatch>,
    disk: Mutex<AwakeDisk>,
    started: Instant,
}

impl WatchedRoot {
    pub(super) fn new(watch: Arc<FileCallWatch>) -> Self {
        #[expect(
            clippy::disallowed_methods,
            reason = "measures pauses between calls, which no port tells"
        )]
        let started = Instant::now();
        Self {
            watch,
            disk: Mutex::default(),
            started,
        }
    }

    fn disk(&self) -> MutexGuard<'_, AwakeDisk> {
        self.disk.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Makes a call to an item in `folder`, or to list it.
    pub(crate) fn call<T>(&self, disk_use: DiskUse, folder: &Path, call: impl FnOnce() -> T) -> T {
        let awake = self
            .disk()
            .answers(disk_use, folder, self.started.elapsed());
        let answer = if awake {
            self.watch.watched(call)
        } else {
            call()
        };
        self.disk()
            .answered(disk_use, folder, self.started.elapsed());
        answer
    }

    /// Tells that `folder` was made.
    pub(crate) fn made(&self, folder: &Path) {
        self.disk().made(folder, self.started.elapsed());
    }
}

#[cfg(test)]
mod tests {
    use std::panic::{AssertUnwindSafe, catch_unwind};
    use std::path::Path;
    use std::sync::Arc;

    use super::{DiskUse, FileCallWatch, WatchedRoot};

    #[test]
    fn a_call_is_watched_once_its_disk_is_awake() {
        let watch = Arc::new(FileCallWatch::default());
        let root = WatchedRoot::new(Arc::clone(&watch));
        let look = || root.call(DiskUse::Metadata, Path::new("a"), || watch.running());
        assert_eq!(look(), None);
        let first = look();
        let second = look();
        assert!(first.is_some() && second.is_some() && first != second);
        assert_eq!(watch.running(), None);
    }

    #[test]
    fn a_folder_the_job_made_is_watched_at_once() {
        let watch = Arc::new(FileCallWatch::default());
        let root = WatchedRoot::new(Arc::clone(&watch));
        root.made(Path::new("a"));
        let running = root.call(DiskUse::Listing, Path::new("a"), || watch.running());
        assert!(running.is_some());
    }

    #[test]
    fn a_call_that_panics_has_ended() {
        let watch = FileCallWatch::default();
        let call = || watch.watched(|| panic!("Simulated"));
        assert!(catch_unwind(AssertUnwindSafe(call)).is_err());
        assert_eq!(watch.running(), None);
    }
}
