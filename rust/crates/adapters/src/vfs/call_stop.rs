//! Counterpart of `apps/worker/src/test-support/disk-fixture.ts`, its `stopAtCall`: a worker that is held
//! at any of its file calls, for the kills at random points. Only for the feature `disk-faults`.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use super::disk_faults::{is_there, rest};
use super::rename_stop::tell_pid;

/// Holds the worker at the call number `at` while the file `stopped`, which then has its pid, is there.
/// The calls that other threads begin meanwhile wait too, so the folders stay as they are.
#[derive(Debug)]
pub(super) struct CallStop {
    at: u32,
    stopped: PathBuf,
    calls: AtomicU32,
}

impl CallStop {
    /// None for a worker that starts while the file is there: it is never held.
    pub(super) fn new(at: u32, stopped: PathBuf) -> Option<Self> {
        let calls = AtomicU32::new(1);
        (!is_there(&stopped)).then_some(Self { at, stopped, calls })
    }

    pub(super) fn meet(&self) {
        let call = self.calls.fetch_add(1, Ordering::Relaxed);
        if call < self.at {
            return;
        }
        if call == self.at {
            tell_pid(&self.stopped);
        }
        while is_there(&self.stopped) {
            rest(Duration::from_millis(10));
        }
    }
}

#[cfg(test)]
#[expect(
    clippy::disallowed_methods,
    reason = "a test looks at the file of a held worker"
)]
mod tests {
    use std::time::Duration;
    use std::{fs, thread};

    use super::{CallStop, rest};

    #[test]
    fn holds_every_call_from_the_given_one_until_the_file_is_gone() {
        let folder = tempfile::tempdir().unwrap();
        let held = folder.path().join("held");
        let stop = CallStop::new(2, held.clone()).unwrap();
        stop.meet();
        assert!(!held.exists());
        thread::scope(|scope| {
            let second = scope.spawn(|| stop.meet());
            while fs::read_to_string(&held).unwrap_or_default().is_empty() {
                rest(Duration::from_millis(1));
            }
            let third = scope.spawn(|| stop.meet());
            rest(Duration::from_millis(30));
            assert!(!second.is_finished() && !third.is_finished());
            // A worker of a later attempt goes on.
            assert!(CallStop::new(1, held.clone()).is_none());
            fs::remove_file(&held).unwrap();
        });
        stop.meet();
        assert!(!held.exists());
    }
}
