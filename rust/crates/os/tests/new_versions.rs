//! A file is held and its new version takes over what it is besides its content.

#![expect(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "the test sets up and looks at real files"
)]

use std::ffi::OsStr;
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use fdash_os::fs::{FileTime, Folder, NotCarried, Root};

const OLD: &str = "old.mp3";
const NEW: &str = ".new";
const TIME_MS: i64 = 1_600_000_000_123;

fn folder_of(dir: &Path) -> Folder {
    Root::open(dir).unwrap().folder(&[]).unwrap()
}

/// Replaces the content of `old.mp3` and answers what was lost.
fn replaced(dir: &Path) -> Vec<NotCarried> {
    let folder = folder_of(dir);
    let old = folder.hold_file(OsStr::new(OLD)).unwrap();
    let mut new = folder.new_version(OsStr::new(NEW), &old).unwrap();
    new.write(b"new ").unwrap();
    new.write(b"content").unwrap();
    let lost = new.take_over(&old, FileTime::from_ms(TIME_MS)).unwrap();
    new.sync().unwrap();
    new.forget_cached();
    let mut read = [0; 16];
    assert_eq!(new.read_at(&mut read, 4).unwrap(), 7);
    assert_eq!(&read[..7], b"content");
    new.replace(&folder, OsStr::new(NEW), OsStr::new(OLD))
        .unwrap();
    drop((old, new));
    assert_eq!(fs::read(dir.join(OLD)).unwrap(), b"new content");
    assert!(!dir.join(NEW).exists());
    let stats = folder.stats_of(OsStr::new(OLD)).unwrap();
    assert_eq!(stats.modified, FileTime::from_ms(TIME_MS));
    lost
}

#[test]
fn a_plain_file_loses_nothing() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join(OLD), "old").unwrap();
    assert_eq!(replaced(dir.path()), []);
}

#[test]
fn a_new_version_that_is_not_used_leaves_nothing() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join(OLD), "old").unwrap();
    let folder = folder_of(dir.path());
    let old = folder.hold_file(OsStr::new(OLD)).unwrap();
    let new = folder.new_version(OsStr::new(NEW), &old).unwrap();
    let again = folder.new_version(OsStr::new(NEW), &old).unwrap_err();
    assert_eq!(again.kind(), ErrorKind::AlreadyExists);
    new.remove(&folder, OsStr::new(NEW)).unwrap();
    assert!(!dir.path().join(NEW).exists());
    assert_eq!(fs::read(dir.path().join(OLD)).unwrap(), b"old");
}

#[test]
fn a_file_is_held_once_and_not_while_it_is_written() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(OLD);
    fs::write(&path, "old").unwrap();
    let folder = folder_of(dir.path());
    let held = folder.hold_file(OsStr::new(OLD)).unwrap();
    // Everybody may still read it.
    assert_eq!(fs::read(&path).unwrap(), b"old");
    let again = folder.hold_file(OsStr::new(OLD)).unwrap_err();
    assert!(is_busy(&again), "{again:?}");
    drop(held);
    let writer = fs::OpenOptions::new().write(true).open(&path).unwrap();
    let written = folder.hold_file(OsStr::new(OLD)).unwrap_err();
    assert!(is_busy(&written), "{written:?}");
    drop(writer);
    let held = folder.hold_file(OsStr::new(OLD)).unwrap();
    assert!(held.is_ordinary().unwrap() && !held.is_read_only().unwrap());
    assert!(!held.is_wanted().unwrap());
}

fn is_busy(error: &std::io::Error) -> bool {
    // ERROR_SHARING_VIOLATION and ERROR_LOCK_VIOLATION have no kind of their own.
    let codes: &[i32] = if cfg!(windows) { &[32, 33] } else { &[16] };
    error
        .raw_os_error()
        .is_some_and(|code| codes.contains(&code))
}

#[cfg(windows)]
mod windows {
    use std::os::windows::fs::{MetadataExt as _, OpenOptionsExt as _};

    use super::*;

    const HIDDEN_AND_SYSTEM: u32 = 2 | 4;

    #[test]
    fn streams_attributes_and_the_creation_time_go_along() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(OLD);
        fs::write(&path, "old").unwrap();
        let stream = |name: &str| format!("{}:{name}", path.display());
        let large: Vec<u8> = (0..700_000_u32).map(|at| at.to_le_bytes()[0]).collect();
        fs::write(stream("Zone.Identifier"), "[ZoneTransfer]\r\nZoneId=3").unwrap();
        fs::write(stream("large"), &large).unwrap();
        let mut attrib = std::process::Command::new("attrib");
        let changed = attrib.args(["+H", "+S"]).arg(&path).output().unwrap();
        assert!(changed.status.success());
        let before = fs::metadata(&path).unwrap();
        // So the creation times would differ.
        std::thread::sleep(std::time::Duration::from_millis(20));
        assert_eq!(replaced(dir.path()), []);
        let after = fs::metadata(&path).unwrap();
        assert_eq!(after.creation_time(), before.creation_time());
        assert_eq!(after.file_attributes() & 6, HIDDEN_AND_SYSTEM);
        assert_eq!(fs::read(stream("large")).unwrap(), large);
        let zone = fs::read(stream("Zone.Identifier")).unwrap();
        assert_eq!(zone, b"[ZoneTransfer]\r\nZoneId=3");
    }

    #[test]
    fn a_held_file_cannot_be_opened_to_write_and_one_that_is_not_shared_is_busy() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(OLD);
        fs::write(&path, "old").unwrap();
        let folder = folder_of(dir.path());
        let held = folder.hold_file(OsStr::new(OLD)).unwrap();
        let writer = fs::OpenOptions::new().write(true).open(&path);
        assert!(is_busy(&writer.unwrap_err()));
        drop(held);
        let alone = fs::OpenOptions::new().read(true).share_mode(0).open(&path);
        let alone = alone.unwrap();
        assert!(is_busy(&folder.hold_file(OsStr::new(OLD)).unwrap_err()));
        drop(alone);
    }

    #[test]
    fn a_read_only_file_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(OLD);
        fs::write(&path, "old").unwrap();
        let mut permissions = fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&path, permissions).unwrap();
        let held = folder_of(dir.path()).hold_file(OsStr::new(OLD)).unwrap();
        assert!(held.is_read_only().unwrap());
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use std::os::fd::AsFd as _;
    use std::os::unix::fs::PermissionsExt as _;

    use rustix::fs::{XattrFlags, fgetxattr, fsetxattr};

    use super::*;

    const LIST: &str = "system.posix_acl_access";
    /// Read and write for the owner, read for user 12345 and the group, nothing for others.
    const ENTRIES: [(u16, u16, u32); 5] = [
        (0x01, 6, u32::MAX),
        (0x02, 4, 12345),
        (0x04, 4, u32::MAX),
        (0x10, 4, u32::MAX),
        (0x20, 0, u32::MAX),
    ];

    fn access_list() -> Vec<u8> {
        let mut list = 2_u32.to_le_bytes().to_vec();
        for (tag, may, whom) in ENTRIES {
            list.extend(tag.to_le_bytes());
            list.extend(may.to_le_bytes());
            list.extend(whom.to_le_bytes());
        }
        list
    }

    fn attribute(path: &Path, name: &str) -> Option<Vec<u8>> {
        let mut value = vec![0; 1024];
        let file = fs::File::open(path).unwrap();
        let length = fgetxattr(file.as_fd(), name, &mut value[..]).ok()?;
        value.truncate(length);
        Some(value)
    }

    fn set_attribute(path: &Path, name: &str, value: &[u8]) -> bool {
        let file = fs::File::open(path).unwrap();
        fsetxattr(file.as_fd(), name, value, XattrFlags::empty()).is_ok()
    }

    #[test]
    fn mode_and_attributes_go_along() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(OLD);
        fs::write(&path, "old").unwrap();
        for mode in [0o600, 0o644, 0o4751, 0o200 | 0o444] {
            fs::set_permissions(&path, fs::Permissions::from_mode(mode)).unwrap();
            let has_attributes = set_attribute(&path, "user.rating", b"5");
            assert_eq!(replaced(dir.path()), []);
            let now = fs::metadata(&path).unwrap().permissions().mode() & 0o7777;
            assert_eq!(now, mode);
            assert!(!has_attributes || attribute(&path, "user.rating").unwrap() == b"5");
        }
    }

    #[test]
    fn an_access_list_goes_along_and_none_comes_from_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(OLD);
        fs::write(&path, "old").unwrap();
        if !set_attribute(&path, LIST, &access_list()) {
            // The filesystem of this machine has no access lists.
            return;
        }
        assert_eq!(replaced(dir.path()), []);
        assert_eq!(attribute(&path, LIST).unwrap(), access_list());

        // Now the folder has one for its new files, and the file has none.
        let bare = dir.path().join("bare");
        fs::create_dir(&bare).unwrap();
        fs::write(bare.join(OLD), "old").unwrap();
        fs::set_permissions(bare.join(OLD), fs::Permissions::from_mode(0o640)).unwrap();
        assert!(set_attribute(
            &bare,
            "system.posix_acl_default",
            &access_list()
        ));
        assert_eq!(replaced(&bare), []);
        assert_eq!(attribute(&bare.join(OLD), LIST), None);
        let now = fs::metadata(bare.join(OLD)).unwrap().permissions().mode() & 0o7777;
        assert_eq!(now, 0o640);
    }

    /// Only the superuser can prepare it, so it runs in the container of the checks (docs/testing.md).
    #[test]
    fn the_owner_goes_along_where_this_user_may_give_files_away() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(OLD);
        fs::write(&path, "old").unwrap();
        if std::os::unix::fs::chown(&path, Some(12345), Some(23456)).is_err() {
            return;
        }
        fs::set_permissions(&path, fs::Permissions::from_mode(0o6755)).unwrap();
        assert_eq!(replaced(dir.path()), []);
        let found = rustix::fs::stat(&path).unwrap();
        assert_eq!((found.st_uid, found.st_gid), (12345, 23456));
        assert_eq!(found.st_mode & 0o7777, 0o6755);
    }

    #[test]
    fn a_program_that_wants_to_write_a_held_file_shows() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(OLD);
        fs::write(&path, "old").unwrap();
        let folder = folder_of(dir.path());
        let held = folder.hold_file(OsStr::new(OLD)).unwrap();
        let writer = {
            use std::os::unix::fs::OpenOptionsExt as _;
            let mut options = fs::OpenOptions::new();
            // O_NONBLOCK: it is refused instead of waiting.
            options.write(true).custom_flags(0o4000).open(&path)
        };
        assert_eq!(writer.unwrap_err().kind(), ErrorKind::WouldBlock);
        assert!(held.is_wanted().unwrap());
    }

    #[test]
    fn a_link_is_not_held() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("file"), "old").unwrap();
        std::os::unix::fs::symlink("file", dir.path().join(OLD)).unwrap();
        assert!(folder_of(dir.path()).hold_file(OsStr::new(OLD)).is_err());
    }
}
