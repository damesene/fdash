//! Whether the disk of a root is known to be awake: one that sleeps takes many seconds to answer.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// What a call needs from a disk; the system may have the one in its memory and not the other.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DiskUse {
    /// Reads the names in a folder.
    Listing,
    /// Looks at an item of a folder, or opens it to read.
    Metadata,
    /// Reads the data of a file in a folder.
    Read,
    /// Makes an item, or opens a file to write.
    Create,
    /// Renames or removes an item.
    Change,
    /// Puts data or times into an open file.
    Write,
}

/// A disk can be set to sleep after 5 seconds at the least (`hdparm -S 1`; a NAS usually waits minutes),
/// so one that answered within this time is still awake.
const PAUSE: Duration = Duration::from_secs(5);
/// Folders remembered; asking again costs little.
const MAX_FOLDERS: usize = 8_192;

/// Tells whether a root's disk is known to be awake. Waking takes many seconds, longer than the
/// supervisor waits for a heartbeat, so a call that may wake it is not watched. The system answers from
/// memory while the disk sleeps, so an answer shows only that the same kind of call in the same folder
/// is safe: what a folder holds is mostly in memory together or not at all. The names alone may be there
/// without the items, so the first listing proves nothing about these. Changes are judged for the
/// whole root: the folder itself was read by the lookup that comes before each of them.
///
/// Times are counted from any one moment, the same for all calls.
#[derive(Debug, Default)]
pub(crate) struct AwakeDisk {
    folders: HashMap<PathBuf, FolderAnswers>,
    create: Answer,
    change: Answer,
    write: Answer,
}

/// When a kind of call was answered last.
type Answer = Option<Duration>;

#[derive(Debug, Default)]
struct FolderAnswers {
    listing: Answer,
    metadata: Answer,
    read: Answer,
}

fn is_recent(answer: Answer, now: Duration) -> bool {
    answer.is_some_and(|last| now.saturating_sub(last) < PAUSE)
}

impl AwakeDisk {
    /// Whether the disk answers this kind of call at once. `folder` holds the item, or is the one listed.
    pub(crate) fn answers(&self, disk_use: DiskUse, folder: &Path, now: Duration) -> bool {
        let of_folder = |answer: fn(&FolderAnswers) -> Answer| {
            let answers = self.folders.get(folder);
            is_recent(answers.and_then(answer), now)
        };
        match disk_use {
            DiskUse::Listing => of_folder(|folder| folder.listing),
            DiskUse::Metadata => of_folder(|folder| folder.metadata),
            DiskUse::Read => of_folder(|folder| folder.read),
            DiskUse::Create => is_recent(self.create, now),
            DiskUse::Change => is_recent(self.change, now),
            DiskUse::Write => is_recent(self.write, now),
        }
    }

    /// A call answered; one that failed did too (most look for a free name).
    pub(crate) fn answered(&mut self, disk_use: DiskUse, folder: &Path, now: Duration) {
        let answer = Some(now);
        match disk_use {
            DiskUse::Create => self.create = answer,
            DiskUse::Change => self.change = answer,
            DiskUse::Write => self.write = answer,
            DiskUse::Read => self.update(folder, |folder| folder.read = answer),
            DiskUse::Metadata => self.update(folder, |folder| folder.metadata = answer),
            DiskUse::Listing => self.update(folder, |folder| {
                if !is_recent(folder.listing, now) {
                    folder.metadata = None;
                }
                folder.listing = answer;
            }),
        }
    }

    /// A folder was made: it is empty, so there is nothing in it to read from the disk.
    pub(crate) fn made(&mut self, folder: &Path, now: Duration) {
        self.update(folder, |folder| {
            folder.listing = Some(now);
            folder.metadata = Some(now);
        });
    }

    fn update(&mut self, folder: &Path, change: impl FnOnce(&mut FolderAnswers)) {
        if let Some(answers) = self.folders.get_mut(folder) {
            return change(answers);
        }
        if self.folders.len() >= MAX_FOLDERS {
            self.folders.clear();
        }
        change(self.folders.entry(folder.to_owned()).or_default());
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::time::Duration;

    use super::{AwakeDisk, DiskUse, MAX_FOLDERS};

    const FOLDER: &str = "media/a";
    const PER_FOLDER: [DiskUse; 3] = [DiskUse::Listing, DiskUse::Metadata, DiskUse::Read];
    const PER_ROOT: [DiskUse; 3] = [DiskUse::Create, DiskUse::Change, DiskUse::Write];

    /// Answers a call and tells whether the disk was known to be awake before it.
    fn call(disk: &mut AwakeDisk, disk_use: DiskUse, folder: &str, seconds: u64) -> bool {
        let now = Duration::from_secs(seconds);
        let awake = disk.answers(disk_use, Path::new(folder), now);
        disk.answered(disk_use, Path::new(folder), now);
        awake
    }

    #[test]
    fn the_first_call_of_each_kind_may_wake_the_disk() {
        for disk_use in PER_FOLDER.into_iter().chain(PER_ROOT) {
            let mut disk = AwakeDisk::default();
            assert!(!call(&mut disk, disk_use, FOLDER, 0), "{disk_use:?}");
            assert!(call(&mut disk, disk_use, FOLDER, 0), "{disk_use:?}");
            let others = PER_FOLDER.into_iter().chain(PER_ROOT);
            for other in others.filter(|other| *other != disk_use) {
                let now = Duration::ZERO;
                assert!(!disk.answers(other, Path::new(FOLDER), now), "{other:?}");
            }
        }
    }

    #[test]
    fn a_disk_may_sleep_after_a_pause_of_five_seconds() {
        let mut disk = AwakeDisk::default();
        call(&mut disk, DiskUse::Metadata, FOLDER, 10);
        assert!(call(&mut disk, DiskUse::Metadata, FOLDER, 14));
        assert!(call(&mut disk, DiskUse::Metadata, FOLDER, 18));
        assert!(!call(&mut disk, DiskUse::Metadata, FOLDER, 23));
        assert!(call(&mut disk, DiskUse::Metadata, FOLDER, 23));
    }

    #[test]
    fn what_a_folder_holds_is_judged_by_folder_and_changes_by_root() {
        let mut disk = AwakeDisk::default();
        for disk_use in PER_FOLDER {
            call(&mut disk, disk_use, FOLDER, 0);
            assert!(!call(&mut disk, disk_use, "media/b", 0), "{disk_use:?}");
        }
        for disk_use in PER_ROOT {
            call(&mut disk, disk_use, FOLDER, 0);
            assert!(call(&mut disk, disk_use, "media/b", 0), "{disk_use:?}");
        }
    }

    #[test]
    fn the_first_listing_proves_nothing_about_the_items() {
        let mut disk = AwakeDisk::default();
        call(&mut disk, DiskUse::Metadata, FOLDER, 0);
        call(&mut disk, DiskUse::Listing, FOLDER, 0);
        assert!(!call(&mut disk, DiskUse::Metadata, FOLDER, 0));
        assert!(call(&mut disk, DiskUse::Listing, FOLDER, 0));
        assert!(call(&mut disk, DiskUse::Metadata, FOLDER, 0));
    }

    #[test]
    fn a_folder_that_was_made_has_nothing_to_read() {
        let mut disk = AwakeDisk::default();
        disk.made(Path::new(FOLDER), Duration::ZERO);
        assert!(call(&mut disk, DiskUse::Listing, FOLDER, 0));
        assert!(call(&mut disk, DiskUse::Metadata, FOLDER, 0));
        assert!(!call(&mut disk, DiskUse::Read, FOLDER, 0));
    }

    #[test]
    fn forgets_the_folders_when_there_are_too_many() {
        let mut disk = AwakeDisk::default();
        for index in 0..=MAX_FOLDERS {
            call(&mut disk, DiskUse::Metadata, &index.to_string(), 0);
        }
        assert_eq!(disk.folders.len(), 1);
        let last = MAX_FOLDERS.to_string();
        assert!(call(&mut disk, DiskUse::Metadata, &last, 0));
    }
}
