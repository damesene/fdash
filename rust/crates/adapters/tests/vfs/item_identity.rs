//! Counterpart of `packages/adapters-node/src/vfs/item-identity.test.ts`.

use std::fs::{self, File};
use std::io::Write as _;
use std::time::{Duration, UNIX_EPOCH};

use fdash_adapters::vfs::LocalVfs;
use fdash_application::ports::BlockingVfs as _;
use fdash_application::testing::test_path;
use fdash_domain::Entry;

use crate::folder::TestFolder;

fn stat(vfs: &LocalVfs, name: &str) -> Entry {
    vfs.stat(&test_path(&format!("/media/{name}"))).unwrap()
}

/// The item once its change time differs from its creation time: file times move in steps of some
/// milliseconds. A filesystem that keeps no creation time never gets there.
fn changed(folder: &TestFolder, vfs: &LocalVfs, name: &str) -> Entry {
    for _ in 0..500 {
        let file = File::options()
            .write(true)
            .open(folder.path(&format!("root/{name}")));
        let time = UNIX_EPOCH + Duration::from_secs(2_000_000_000);
        file.unwrap().set_modified(time).unwrap();
        let entry = stat(vfs, name);
        if entry.born.is_some() {
            return entry;
        }
    }
    stat(vfs, name)
}

#[test]
fn stays_the_same_when_the_item_is_renamed_and_edited() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    folder.file("root/a", "content");
    let before = changed(&folder, &vfs, "a");
    fs::rename(folder.path("root/a"), folder.path("root/b")).unwrap();
    let file = File::options().append(true).open(folder.path("root/b"));
    file.unwrap().write_all(b" and more").unwrap();
    let after = stat(&vfs, "b");
    assert_eq!((after.identity, after.born), (before.identity, before.born));
}

#[test]
fn tells_a_new_file_from_a_deleted_one_whose_number_it_got() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    for _ in 0..20 {
        folder.file("root/a", "content");
        let before = changed(&folder, &vfs, "a");
        fs::remove_file(folder.path("root/a")).unwrap();
        folder.file("root/b", "another");
        let other = stat(&vfs, "b");
        // The number is reused on ext4 and others; where it is not, the identity tells them apart.
        let same_number = other.identity == before.identity && other.born.is_some();
        assert!(!same_number || other.born != before.born);
        fs::remove_file(folder.path("root/b")).unwrap();
    }
}
