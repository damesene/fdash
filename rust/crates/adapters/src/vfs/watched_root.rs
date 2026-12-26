//! Decides which calls to a root the heartbeat of a job watches (ADR-0040, 2).

use std::borrow::Cow;
use std::ffi::OsStr;
use std::io;
use std::path::Path;
#[cfg(feature = "disk-faults")]
use std::path::PathBuf;
#[cfg(feature = "disk-faults")]
use std::sync::OnceLock;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Instant;

use super::FileCallWatch;
use super::awake_disk::{AwakeDisk, DiskUse};
#[cfg(feature = "disk-faults")]
use super::disk_faults::DiskFaults;

/// Watches the calls to one root, except those that may have to wait until its disk is awake: that takes
/// longer than the supervisor waits.
#[derive(Debug)]
pub(super) struct WatchedRoot {
    watch: Arc<FileCallWatch>,
    disk: Mutex<AwakeDisk>,
    started: Instant,
    /// With the path of the root.
    #[cfg(feature = "disk-faults")]
    faults: OnceLock<(Arc<DiskFaults>, PathBuf)>,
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
            #[cfg(feature = "disk-faults")]
            faults: OnceLock::new(),
        }
    }

    /// Makes the disk of the root at `os_path` as bad as `faults` say.
    #[cfg(feature = "disk-faults")]
    pub(super) fn set_faults(&self, faults: Arc<DiskFaults>, os_path: PathBuf) {
        // Set once, right after the root was made.
        let _already = self.faults.set((faults, os_path));
    }

    fn disk(&self) -> MutexGuard<'_, AwakeDisk> {
        self.disk.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Makes a call to an item in `folder`, or to list it.
    pub(crate) fn call<T, E: From<io::Error>>(
        &self,
        disk_use: DiskUse,
        folder: &Path,
        call: impl FnOnce() -> Result<T, E>,
    ) -> Result<T, E> {
        #[cfg(feature = "disk-faults")]
        let call = || {
            if let Some((faults, root)) = self.faults.get() {
                faults.refuse(disk_use, &root.join(folder))?;
            }
            call()
        };
        self.call_each(disk_use, folder, call)
    }

    /// Makes calls to items in `folder` as one, whose failures `call` answers in its own way.
    pub(crate) fn call_each<T>(
        &self,
        disk_use: DiskUse,
        folder: &Path,
        call: impl FnOnce() -> T,
    ) -> T {
        let awake = self
            .disk()
            .answers(disk_use, folder, self.started.elapsed());
        #[cfg(feature = "disk-faults")]
        let call = || {
            if let Some((faults, root)) = self.faults.get() {
                faults.meet(disk_use, &root.join(folder));
            }
            call()
        };
        let answer = if awake {
            self.watch.watched(call)
        } else {
            call()
        };
        self.disk()
            .answered(disk_use, folder, self.started.elapsed());
        answer
    }

    /// Makes a call to the item `name` in `folder`.
    #[cfg_attr(
        not(feature = "disk-faults"),
        expect(unused_variables, reason = "only a simulated disk asks for the name")
    )]
    pub(crate) fn call_item<T>(
        &self,
        disk_use: DiskUse,
        folder: &Path,
        name: &OsStr,
        call: impl FnOnce() -> io::Result<T>,
    ) -> io::Result<T> {
        #[cfg(feature = "disk-faults")]
        let call = || {
            if let Some((faults, root)) = self.faults.get() {
                faults.meet_item(&root.join(folder).join(name));
            }
            call()
        };
        self.call(disk_use, folder, call)
    }

    /// What the disk stores of `bytes` in a file in `folder`: all of them, unless it is a simulated one.
    #[cfg_attr(
        not(feature = "disk-faults"),
        expect(
            unused_variables,
            clippy::unused_self,
            reason = "only a simulated disk stores something else"
        )
    )]
    pub(super) fn stored<'b>(&self, folder: &Path, bytes: &'b [u8]) -> Cow<'b, [u8]> {
        #[cfg(feature = "disk-faults")]
        if let Some((faults, root)) = self.faults.get() {
            return faults.stored(&root.join(folder), bytes);
        }
        Cow::Borrowed(bytes)
    }

    /// Makes a rename between items with these names.
    #[cfg_attr(
        not(feature = "disk-faults"),
        expect(
            unused_variables,
            clippy::unused_self,
            reason = "only a simulated disk stops at a rename"
        )
    )]
    pub(crate) fn rename<T>(&self, names: [&OsStr; 2], rename: impl FnOnce() -> T) -> T {
        #[cfg(feature = "disk-faults")]
        if let Some((faults, _)) = self.faults.get() {
            return faults.rename(names, rename);
        }
        rename()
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
        let look = || root.call_each(DiskUse::Metadata, Path::new("a"), || watch.running());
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
        let running = root.call_each(DiskUse::Listing, Path::new("a"), || watch.running());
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
