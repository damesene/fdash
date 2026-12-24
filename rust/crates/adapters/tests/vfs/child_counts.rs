//! Counterpart of `packages/adapters-node/src/vfs/child-counts.test.ts`.

use std::path::Path;
use std::sync::Arc;

use fdash_adapters::system::SystemClock;
use fdash_adapters::vfs::LocalVfs;
use fdash_application::ports::{BlockingVfs as _, ListOptions};
use fdash_application::testing::test_path;

use crate::folder::{TestFolder, list, names_of};
use crate::listing::TickingClock;

fn counts(vfs: &LocalVfs, path: &str) -> Vec<Option<u64>> {
    let entries = list(vfs, path);
    entries.iter().map(|entry| entry.child_count).collect()
}

fn setup() -> TestFolder {
    let folder = TestFolder::new();
    folder.file("root/Nested/.hidden", "");
    folder.file("root/Nested/a.txt", "a");
    folder.folder("root/Nested/Inner/Deep");
    folder.folder("root/Empty");
    folder.file("root/file.txt", "file");
    folder
}

#[test]
fn counts_the_items_of_folders_hidden_ones_included_and_nothing_for_files() {
    let folder = setup();
    let vfs = folder.root();
    let names = names_of(&list(&vfs, "/media"));
    assert_eq!(names, ["Empty", "Nested", "docs", "file.txt"]);
    assert_eq!(counts(&vfs, "/media"), [Some(0), Some(3), Some(1), None]);
    assert_eq!(counts(&vfs, "/media/Nested"), [None, Some(1), None]);
    let options = ListOptions {
        child_counts: false,
        ..ListOptions::default()
    };
    let listed = vfs.list(&test_path("/media"), &options).unwrap().entries;
    assert!(listed.iter().all(|entry| entry.child_count.is_none()));
}

/// Takes the right to list `folder` from everyone, or gives it back (Windows has no mode bits).
fn set_readable(folder: &Path, readable: bool) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let mode = if readable { 0o755 } else { 0 };
        std::fs::set_permissions(folder, std::fs::Permissions::from_mode(mode)).unwrap();
    }
    #[cfg(windows)]
    {
        // S-1-1-0 is Everyone, whose name depends on the language of Windows.
        let arguments: &[&str] = if readable {
            &["/remove:d", "*S-1-1-0"]
        } else {
            &["/deny", "*S-1-1-0:(RD)"]
        };
        let set = std::process::Command::new("icacls")
            .arg(folder)
            .args(arguments)
            .output()
            .unwrap();
        assert!(set.status.success());
    }
}

#[test]
fn leaves_the_count_out_for_a_folder_it_cannot_read_and_still_lists() {
    let folder = setup();
    folder.file("root/Locked/x", "");
    let locked = folder.path("root/Locked");
    set_readable(&locked, false);
    // The root user may read everything, so there it cannot be simulated.
    let is_locked = std::fs::read_dir(&locked).is_err();
    let found = counts(&folder.root(), "/media");
    set_readable(&locked, true);
    let of_locked = if is_locked { None } else { Some(1) };
    assert_eq!(found, [Some(0), of_locked, Some(3), Some(1), None]);
}

#[test]
fn counts_nothing_when_the_listing_has_too_many_folders() {
    let folder = TestFolder::new();
    for index in 0..=2_000 {
        folder.folder(&format!("root/many/{index}"));
    }
    let vfs = folder.root_with(Arc::new(SystemClock), |_| ());
    let counts = counts(&vfs, "/media/many");
    assert_eq!(counts.len(), 2_001);
    assert!(counts.iter().all(Option::is_none));
}

#[test]
fn keeps_the_counts_finished_in_time_and_drops_the_rest() {
    let folder = setup();
    // 1.5 s for all: the looks at the clock before two of the three folders are in time.
    for (step, counted) in [(600, 2), (1_500, 0)] {
        let vfs = folder.root_with(TickingClock::new(step), |_| ());
        let counts = counts(&vfs, "/media");
        assert_eq!(counts.iter().flatten().count(), counted);
    }
}
