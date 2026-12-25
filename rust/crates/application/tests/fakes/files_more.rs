//! What a root in memory can be told to be, and roots side by side.

use std::sync::Arc;

use fdash_application::ports::{
    BlockingRoots, BlockingVfs, BytesReader, ReadOptions, RenameOptions, WriteOptions,
};
use fdash_application::testing::{
    FakeClock, Identities, InMemoryRootRegistry, InMemoryVfs, test_path,
};
use fdash_domain::{DomainErrorCode, EntryKind};

use super::files::{code, empty, media, overwrite, write};

#[test]
fn rejects_every_mutation_on_a_read_only_root() {
    let vfs = empty().with_capabilities(|capabilities| capabilities.writable = false);
    vfs.seed_file("/a", "x");
    let (a, b) = (media("/a"), media("/b"));
    let read_only = Some(DomainErrorCode::RootReadOnly);
    let options = RenameOptions::default();
    assert_eq!(code(BlockingVfs::mkdir(&vfs, &b, None)), read_only);
    assert_eq!(write(&vfs, "/b", "x", overwrite(false)), read_only);
    let renamed = BlockingVfs::rename(&vfs, &a, &b, &options);
    assert_eq!(code(renamed), read_only);
    assert_eq!(code(BlockingVfs::remove(&vfs, &a, false)), read_only);
    assert_eq!(vfs.read_text("/a").as_deref(), Some("x"));
}

#[test]
fn ignores_case_where_the_root_does() {
    let vfs = empty().with_capabilities(|capabilities| capabilities.case_sensitive = false);
    vfs.seed_file("/Readme.md", "x");
    let taken = write(&vfs, "/README.MD", "y", overwrite(false));
    assert_eq!(taken, Some(DomainErrorCode::AlreadyExists));
    assert_eq!(code(BlockingVfs::stat(&vfs, &media("/readme.md"))), None);
}

#[test]
fn holds_no_more_than_its_capacity() {
    let vfs = empty().with_capacity(10);
    vfs.seed_file("/a", "12345");
    assert_eq!(
        BlockingVfs::free_space(&vfs, &test_path("/media")),
        Ok(Some(5))
    );
    let full = write(&vfs, "/b", "123456", overwrite(false));
    assert_eq!(full, Some(DomainErrorCode::NoSpace));
    assert!(!vfs.exists("/b"));
    assert_eq!(write(&vfs, "/a", "1234567890", overwrite(true)), None);
}

#[test]
fn keeps_a_given_time_and_a_mode_where_there_are_modes() {
    let options = || WriteOptions {
        mtime_ms: Some(42),
        mode: Some(0o640),
        ..WriteOptions::default()
    };
    let facts = |vfs: &InMemoryVfs| {
        let entry = BlockingVfs::stat(vfs, &media("/f")).unwrap();
        (entry.mtime_ms, entry.mode)
    };
    let plain = empty();
    assert_eq!(write(&plain, "/f", "x", options()), None);
    assert_eq!(facts(&plain), (42, None));
    assert_eq!(write(&plain, "/f", "x", overwrite(true)), None);
    assert_eq!(facts(&plain), (1000, None));
    let posix =
        empty().with_capabilities(|capabilities| capabilities.supports_posix_permissions = true);
    assert_eq!(write(&posix, "/f", "x", options()), None);
    assert_eq!(facts(&posix), (42, Some(0o640)));
}

#[test]
fn creates_symlinks_only_where_supported_and_reports_their_target() {
    let (link, movies) = (media("/link"), media("/Movies"));
    let plain = empty().symlink_code(&link, &movies);
    assert_eq!(plain, Some(DomainErrorCode::Unsupported));
    let vfs = empty().with_capabilities(|capabilities| capabilities.supports_symlinks = true);
    vfs.seed_dir("/Movies");
    assert_eq!(vfs.symlink_code(&link, &movies), None);
    let again = vfs.symlink_code(&link, &movies);
    assert_eq!(again, Some(DomainErrorCode::AlreadyExists));
    let outside = vfs.symlink_code(&media("/link2"), &test_path("/other/x"));
    assert_eq!(outside, Some(DomainErrorCode::OutsideRoot));
    let entry = BlockingVfs::stat(&vfs, &link).unwrap();
    assert_eq!(entry.kind, EntryKind::Symlink);
    assert_eq!(entry.symlink.unwrap().target, Some(movies.clone()));

    // Nothing is written through it by an operation that must stay in its folder.
    let confined = WriteOptions {
        overwrite: true,
        confine_to: Some(media("")),
        ..WriteOptions::default()
    };
    let denied = write(&vfs, "/link", "x", confined);
    assert_eq!(denied, Some(DomainErrorCode::PermissionDenied));
}

trait SymlinkCode {
    fn symlink_code(
        &self,
        path: &fdash_domain::VfsPath,
        target: &fdash_domain::VfsPath,
    ) -> Option<DomainErrorCode>;
}

impl SymlinkCode for InMemoryVfs {
    fn symlink_code(
        &self,
        path: &fdash_domain::VfsPath,
        target: &fdash_domain::VfsPath,
    ) -> Option<DomainErrorCode> {
        code(BlockingVfs::symlink(self, path, target))
    }
}

#[test]
fn copies_from_itself_in_blocking_code() {
    let vfs = empty();
    vfs.seed_file("/a", vec![b'x'; 200_000]);
    let source = BlockingVfs::read(&vfs, &media("/a"), ReadOptions::default());
    let mut content = source.unwrap();
    assert_eq!(content.opened.unwrap().size, 200_000);
    let options = WriteOptions::default();
    let copied = BlockingVfs::write(&vfs, &media("/b"), &mut *content.data, &options);
    assert_eq!(copied, Ok(()));
    assert_eq!(vfs.read_text("/b"), vfs.read_text("/a"));
    let mut data = BytesReader::new("y");
    let refused = BlockingVfs::write(&vfs, &media("/b"), &mut data, &options);
    assert_eq!(code(refused), Some(DomainErrorCode::AlreadyExists));
}

fn root(id: &str, device: &str) -> Arc<InMemoryVfs> {
    let clock = Arc::new(FakeClock::new(1));
    Arc::new(InMemoryVfs::new(&test_path(id), clock).with_device(device))
}

#[test]
fn moves_between_roots_of_one_device_with_one_rename_and_refuses_otherwise() {
    let (a, b, c) = (
        root("/a", "disk1"),
        root("/b", "disk1"),
        root("/c", "disk2"),
    );
    a.seed_file("/x.txt", "x");
    b.seed_dir("/in");
    let roots = InMemoryRootRegistry::new([Arc::clone(&a), Arc::clone(&b), c]);
    let from = test_path("/a/x.txt");
    let rename = |to: &str| {
        let options = RenameOptions::default();
        code(BlockingRoots::rename_across_roots(
            &roots,
            &from,
            &test_path(to),
            &options,
        ))
    };
    let same_device = |to: &str| BlockingRoots::same_device(&roots, &from, &test_path(to));
    assert!(same_device("/b/in") && !same_device("/c"));
    assert_eq!(rename("/c/x.txt"), Some(DomainErrorCode::Unsupported));
    assert_eq!(rename("/b/in/x.txt"), None);
    assert!(!a.exists("/x.txt"));
    assert_eq!(b.read_text("/in/x.txt").as_deref(), Some("x"));
}

#[test]
fn a_second_mount_shows_the_same_items_but_no_rename_leads_across() {
    let disk = root("/a", "disk");
    disk.seed_file("/in/x.txt", "x");
    let mounted = Arc::new(InMemoryVfs::mount_of(&test_path("/b"), &disk, "/in"));
    let roots = InMemoryRootRegistry::new([Arc::clone(&disk), mounted]);
    let (item, seen) = (test_path("/a/in/x.txt"), test_path("/b/x.txt"));
    assert_eq!(BlockingRoots::same_entry(&roots, &item, &seen), Ok(true));
    assert!(BlockingRoots::same_device(&roots, &item, &seen));
    let options = RenameOptions::default();
    let target = test_path("/b/y.txt");
    let renamed = BlockingRoots::rename_across_roots(&roots, &item, &target, &options);
    assert_eq!(code(renamed), Some(DomainErrorCode::Unsupported));
}

#[test]
fn tells_items_apart_as_well_as_its_filesystem_does() {
    let identity = |vfs: &InMemoryVfs, path: &str| {
        let entry = BlockingVfs::stat(vfs, &media(path)).unwrap();
        (entry.identity, entry.born)
    };
    let vfs = empty();
    vfs.seed_file("/a", "").seed_file("/b", "");
    let (number, born) = identity(&vfs, "/a");
    assert_ne!(identity(&vfs, "/b").0, number);
    vfs.reuse_identity("/b", number.as_deref().unwrap());
    let reused = identity(&vfs, "/b");
    assert_eq!(reused.0, number);
    assert_ne!(reused.1, born);
    let lineage = BlockingVfs::folder_lineage(&vfs, &media("")).unwrap();
    assert_eq!(lineage.len(), 1);

    let none = empty().with_identities(Identities::None);
    none.seed_file("/a", "");
    assert_eq!(identity(&none, "/a"), (None, None));
}
