//! Counterpart of `apps/worker/src/test-support/disk-fixture.ts`, its `stopAt` and `stopAfter`: a worker
//! that is held at a rename, so a test can end it at a known step. Only for the feature `disk-faults`.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use std::{fs, process};

use super::disk_faults::{is_there, rest};

/// Holds the worker once, at the rename from or to a file called `name`, while the file `stopped`, which
/// then has its pid, is there.
#[derive(Debug)]
pub(super) struct RenameStop {
    name: String,
    moment: Moment,
    stopped: PathBuf,
    used: AtomicBool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Moment {
    Before,
    After,
}

impl RenameStop {
    pub(super) fn new(name: String, moment: Moment, stopped: PathBuf) -> Self {
        // A worker that starts while the file is there is never held.
        let used = AtomicBool::new(is_there(&stopped));
        Self {
            name,
            moment,
            stopped,
            used,
        }
    }

    pub(super) fn rename<T>(&self, names: [&OsStr; 2], rename: impl FnOnce() -> T) -> T {
        self.hold(Moment::Before, names);
        let renamed = rename();
        self.hold(Moment::After, names);
        renamed
    }

    fn hold(&self, moment: Moment, names: [&OsStr; 2]) {
        let is_here = moment == self.moment && names.contains(&OsStr::new(&self.name));
        if !is_here || self.used.swap(true, Ordering::Relaxed) {
            return;
        }
        tell_pid(&self.stopped);
        while is_there(&self.stopped) {
            rest(Duration::from_millis(10));
        }
    }
}

#[expect(
    clippy::disallowed_methods,
    reason = "tells a test which worker is held"
)]
#[expect(clippy::expect_used, reason = "a test must not pass without its fault")]
pub(super) fn tell_pid(file: &Path) {
    fs::write(file, process::id().to_string()).expect("the file of a held worker can be written");
}

#[cfg(test)]
#[expect(
    clippy::disallowed_methods,
    reason = "a test looks at the file of a held worker"
)]
mod tests {
    use std::ffi::OsStr;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;
    use std::{fs, thread};

    use super::{Moment, RenameStop, rest};

    #[test]
    fn stops_once_before_or_after_the_rename_of_a_name() {
        let folder = tempfile::tempdir().unwrap();
        let held = folder.path().join("held");
        for moment in [Moment::Before, Moment::After] {
            let stop = RenameStop::new("b".to_owned(), moment, held.clone());
            let renamed = AtomicBool::new(false);
            let rename = |names: [&str; 2]| {
                let names = names.map(OsStr::new);
                stop.rename(names, || renamed.store(true, Ordering::SeqCst));
            };
            rename(["a", "c"]);
            assert!(renamed.swap(false, Ordering::SeqCst));
            thread::scope(|scope| {
                let holding = scope.spawn(|| rename(["a", "b"]));
                while fs::read_to_string(&held).unwrap_or_default().is_empty() {
                    rest(Duration::from_millis(1));
                }
                assert!(!holding.is_finished());
                assert_eq!(renamed.load(Ordering::SeqCst), moment == Moment::After);
                fs::remove_file(&held).unwrap();
            });
            assert!(renamed.load(Ordering::SeqCst));
            rename(["b", "a"]);
            assert!(!held.exists());
        }
    }

    #[test]
    fn a_worker_that_starts_after_the_stop_is_not_held() {
        let folder = tempfile::tempdir().unwrap();
        let held = folder.path().join("held");
        fs::write(&held, "not again").unwrap();
        let stop = RenameStop::new("b".to_owned(), Moment::Before, held.clone());
        stop.rename([OsStr::new("a"), OsStr::new("b")], || ());
        assert_eq!(fs::read_to_string(&held).unwrap(), "not again");
    }
}
