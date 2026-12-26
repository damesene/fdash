//! Counts the items in the folders of a listing, within a limit of time.

use std::ops::ControlFlow;

use fdash_application::ports::{CancelSignal, Clock};
use fdash_domain::{Entry, EntryKind};
use fdash_os::fs::Folder;

use super::super::platform_names::os_name;

/// Time one listing may spend on counting before the remaining counts are left out.
const BUDGET_MS: i64 = 1_500;
/// From the part of a listing on with which it has more folders nothing is counted, so huge folders stay fast.
const MAX_FOLDERS: usize = 2_000;
/// Items read between two looks at the clock while one folder is counted.
const CLOCK_CHECK_INTERVAL: u64 = 1_024;

/// What one listing may still count.
#[derive(Debug)]
pub(super) struct ChildCounts {
    left_ms: i64,
    folders: usize,
}

impl ChildCounts {
    pub(super) const fn new() -> Self {
        Self {
            left_ms: BUDGET_MS,
            folders: 0,
        }
    }

    /// Counts the direct children (hidden ones included) of the folders among `entries`, the next items of
    /// `folder`. Best effort: a folder that cannot be read or is none any more, one still counted when the
    /// time is spent, and the folders of a listing with too many of them stay without a count. Links are
    /// never followed.
    pub(super) fn count(
        &mut self,
        entries: &mut [Entry],
        folder: &Folder,
        clock: &dyn Clock,
        signal: Option<&CancelSignal>,
    ) {
        let is_folder = |entry: &&mut Entry| entry.kind == EntryKind::Directory;
        self.folders += entries.iter_mut().filter(is_folder).count();
        if self.folders > MAX_FOLDERS {
            return;
        }
        let started = clock.elapsed();
        let deadline = started + self.left_ms;
        let in_time =
            || !signal.is_some_and(CancelSignal::is_cancelled) && clock.elapsed() < deadline;
        for entry in entries.iter_mut().filter(is_folder) {
            if !in_time() {
                break;
            }
            entry.child_count = count(entry, folder, &in_time);
        }
        self.left_ms -= clock.elapsed() - started;
    }
}

fn count(entry: &Entry, folder: &Folder, in_time: &dyn Fn() -> bool) -> Option<u64> {
    let name = os_name(entry.path.name()?, &entry.path).ok()?;
    let mut count = 0;
    let mut is_complete = true;
    let each = |_: &std::ffi::OsStr| {
        count += 1;
        if count % CLOCK_CHECK_INTERVAL == 0 && !in_time() {
            is_complete = false;
            return ControlFlow::Break(());
        }
        ControlFlow::Continue(())
    };
    folder.folder(&name).ok()?.for_each_name(each).ok()?;
    is_complete.then_some(count)
}
