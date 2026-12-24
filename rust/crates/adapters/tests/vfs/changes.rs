//! Counterpart of `packages/adapters-node/src/vfs/local-mutations.test.ts`: folders, files, removing.

use std::sync::Arc;

use fdash_adapters::system::SystemClock;
use fdash_application::ports::{
    BlockingVfs as _, ByteReader, CancelSource, RenameOptions, WriteOptions,
};
use fdash_application::testing::test_path;
use fdash_domain::{DomainError, DomainErrorCode as Code};

use crate::folder::{TestFolder, code, data, link_folder, list, names_of, overwriting, read};

#[test]
fn creates_folders_and_refuses_existing_ones_missing_parents_and_the_root_itself() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    let mkdir = |path| code(vfs.mkdir(&test_path(path), None));
    assert_eq!(mkdir("/media/docs/new"), None);
    assert!(folder.path("root/docs/new").is_dir());
    assert_eq!(mkdir("/media/docs/new"), Some(Code::AlreadyExists));
    assert_eq!(mkdir("/media/missing/x"), Some(Code::NotFound));
    assert_eq!(mkdir("/media"), Some(Code::ValidationError));
}

#[test]
fn writes_a_file_with_its_time() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    let options = WriteOptions {
        mtime_ms: Some(1_600_000_000_000),
        ..WriteOptions::default()
    };
    let path = test_path("/media/docs/n.t");
    vfs.write(&path, &mut data("hello world"), &options)
        .unwrap();
    assert_eq!(folder.text("root/docs/n.t"), "hello world");
    assert_eq!(vfs.stat(&path).unwrap().mtime_ms, 1_600_000_000_000);
}

#[cfg(windows)]
#[test]
fn refuses_a_name_that_is_not_utf_8() {
    let folder = TestFolder::new();
    let name = fdash_domain::EntryName::from_bytes(b"n\xff.t").unwrap();
    let path = test_path("/media/docs").child(&name);
    let vfs = folder.root();
    let written = vfs.write(&path, &mut data("x"), &overwriting(false));
    assert_eq!(code(written), Some(Code::InvalidName));
    assert_eq!(folder.names("root/docs"), ["a.txt"]);
}

#[cfg(unix)]
#[test]
fn writes_a_file_with_its_mode_under_a_name_that_is_not_utf_8() {
    use std::ffi::OsStr;
    use std::os::unix::ffi::OsStrExt as _;
    use std::os::unix::fs::PermissionsExt as _;

    let folder = TestFolder::new();
    let name = fdash_domain::EntryName::from_bytes(b"n\xff.t").unwrap();
    let path = test_path("/media/docs").child(&name);
    let options = WriteOptions {
        mode: Some(0o640),
        ..WriteOptions::default()
    };
    let vfs = folder.root();
    vfs.write(&path, &mut data("hello"), &options).unwrap();
    let raw = folder.path("root/docs").join(OsStr::from_bytes(b"n\xff.t"));
    assert_eq!(std::fs::read(&raw).unwrap(), b"hello");
    let mode = std::fs::metadata(&raw).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o640);
}

/// Three bytes, and what happens before the next ones.
#[derive(Debug)]
struct Interrupted {
    reads: u32,
    then: Then,
}

#[derive(Debug)]
enum Then {
    Fail,
    Cancel(CancelSource),
}

fn interrupted(then: Then) -> Interrupted {
    Interrupted { reads: 0, then }
}

impl ByteReader for Interrupted {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        self.reads += 1;
        match (&self.then, self.reads) {
            (Then::Fail, 2) => return Err(DomainError::new(Code::IoError, "Source vanished")),
            (Then::Cancel(source), 2) => source.cancel(),
            (_, 3) => return Ok(0),
            _ => {}
        }
        let (part, _) = buffer.split_at_mut(3);
        part.copy_from_slice(b"one");
        Ok(3)
    }
}

#[test]
fn replaces_a_file_only_with_overwrite_never_a_folder_and_leaves_nothing_behind() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    let write = |path, data: &mut dyn ByteReader, overwrite| {
        code(vfs.write(&test_path(path), data, &overwriting(overwrite)))
    };
    let (file, new) = ("/media/docs/a.txt", "/media/docs/new.txt");
    assert_eq!(
        write(file, &mut data("b"), false),
        Some(Code::AlreadyExists)
    );
    assert_eq!(write(file, &mut data("b"), true), None);
    assert_eq!(folder.text("root/docs/a.txt"), "b");
    let onto_folder = write("/media/docs", &mut data("x"), true);
    assert_eq!(onto_folder, Some(Code::AlreadyExists));
    for (path, overwrite) in [(file, true), (new, false)] {
        let failed = write(path, &mut interrupted(Then::Fail), overwrite);
        assert_eq!(failed, Some(Code::IoError));
    }
    assert_eq!(folder.text("root/docs/a.txt"), "b");
    assert_eq!(folder.names("root/docs"), ["a.txt"]);
}

#[test]
fn stops_a_write_when_cancelled_and_removes_the_partial_file() {
    let folder = TestFolder::new();
    let source = CancelSource::new();
    let options = WriteOptions {
        signal: Some(source.signal()),
        ..WriteOptions::default()
    };
    let mut data = interrupted(Then::Cancel(source));
    let path = test_path("/media/docs/c.txt");
    let written = folder.root().write(&path, &mut data, &options);
    assert_eq!(code(written), Some(Code::Cancelled));
    assert_eq!(folder.names("root/docs"), ["a.txt"]);
}

#[test]
fn a_file_written_in_pieces_is_there_when_finished_and_leaves_nothing_when_given_up() {
    let folder = TestFolder::new();
    let vfs = Arc::new(folder.root());
    let replacing = overwriting(true);
    for (name, options) in [("n.t", &overwriting(false)), ("a.txt", &replacing)] {
        let path = test_path("/media/docs").child(&fdash_domain::EntryName::parse(name).unwrap());
        let before = folder.names("root/docs");
        let mut given_up = Arc::clone(&vfs).create(&path, options).unwrap();
        given_up.write(b"half").unwrap();
        assert_eq!(folder.names("root/docs").len(), before.len() + 1);
        drop(given_up);
        assert_eq!(folder.names("root/docs"), before);
        assert_eq!(folder.text("root/docs/a.txt"), "a");
        let mut file = Arc::clone(&vfs).create(&path, options).unwrap();
        file.write(b"wh").unwrap();
        file.write(b"ole").unwrap();
        file.finish().unwrap();
        assert_eq!(folder.text(&format!("root/docs/{name}")), "whole");
        assert_eq!(folder.names("root/docs"), ["a.txt", "n.t"]);
    }
    let taken = Arc::clone(&vfs).create(&test_path("/media/docs/n.t"), &overwriting(false));
    assert_eq!(code(taken), Some(Code::AlreadyExists));
}

#[test]
fn refuses_every_change_on_a_read_only_root() {
    let folder = TestFolder::new();
    let vfs = folder.root_with(Arc::new(SystemClock), |root| root.writable = false);
    let (docs, x) = (test_path("/media/docs"), test_path("/media/x"));
    let results = [
        vfs.mkdir(&x, None),
        vfs.write(&x, &mut data("x"), &overwriting(false)),
        vfs.rename(&docs, &x, &RenameOptions::default()),
        vfs.symlink(&x, &docs),
        vfs.remove(&docs, true),
    ];
    for result in results {
        assert_eq!(code(result), Some(Code::RootReadOnly));
    }
    assert_eq!(folder.names("root"), ["docs"]);
}

#[test]
fn removes_files_links_and_trees_and_refuses_a_filled_folder_without_recursive() {
    let folder = TestFolder::new();
    folder.file("outside/keep.txt", "keep");
    folder.file("root/tree/deep/x", "x");
    link_folder(&folder.path("outside"), &folder.path("root/tree/out"));
    let vfs = folder.root();
    let tree = test_path("/media/tree");
    let not_empty = vfs.remove(&tree, false).unwrap_err();
    let reason = not_empty.details.unwrap().get("reason").cloned();
    assert_eq!(reason, Some("notEmpty".into()));
    vfs.remove(&tree, true).unwrap();
    assert_eq!(folder.names("root"), ["docs"]);
    // Of the link only the link itself is gone.
    assert_eq!(folder.text("outside/keep.txt"), "keep");
    let file = test_path("/media/docs/a.txt");
    vfs.remove(&file, false).unwrap();
    assert_eq!(code(vfs.remove(&file, false)), Some(Code::NotFound));
}

#[test]
fn removes_a_very_deep_tree() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    let mut path = test_path("/media/deep");
    vfs.mkdir(&path, None).unwrap();
    for level in 0..300 {
        // Files before and after the folder that leads down, in any order the disk lists them.
        for name in ["a", "z"] {
            let file = path.child(&fdash_domain::EntryName::parse(name).unwrap());
            if level % 10 == 0 {
                vfs.write(&file, &mut data("x"), &overwriting(false))
                    .unwrap();
            }
        }
        path = path.child(&fdash_domain::EntryName::parse("d").unwrap());
        vfs.mkdir(&path, None).unwrap();
    }
    vfs.remove(&test_path("/media/deep"), true).unwrap();
    assert_eq!(folder.names("root"), ["docs"]);
}

/// The test above in a process that may open far fewer files than the tree has levels.
#[cfg(unix)]
#[test]
fn removes_a_tree_that_is_deeper_than_the_process_may_open_files() {
    let limited = std::process::Command::new("/bin/sh")
        .args(["-c", "ulimit -n 64 && exec \"$0\" \"$@\""])
        .arg(std::env::current_exe().unwrap())
        .args(["--exact", "changes::removes_a_very_deep_tree"])
        .output()
        .unwrap();
    let output = String::from_utf8_lossy(&limited.stdout);
    assert!(limited.status.success(), "{output}");
    assert!(output.contains("1 passed"), "{output}");
}

#[test]
fn works_below_a_path_longer_than_the_260_characters_windows_programs_are_limited_to() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    let mut path = String::from("/media");
    for index in 0..8 {
        path = format!("{path}/folder {index} {}", "x".repeat(40));
        vfs.mkdir(&test_path(&path), None).unwrap();
    }
    let (a, b) = (format!("{path}/a.txt"), format!("{path}/b.txt"));
    let (from, to) = (test_path(&a), test_path(&b));
    vfs.write(&from, &mut data("deep"), &overwriting(false))
        .unwrap();
    vfs.rename(&from, &to, &RenameOptions::default()).unwrap();
    assert_eq!(names_of(&list(&vfs, &path)), ["b.txt"]);
    assert_eq!(read(&vfs, &b).unwrap(), "deep");
    let top = format!("/media/folder 0 {}", "x".repeat(40));
    vfs.remove(&test_path(&top), true).unwrap();
    assert_eq!(folder.names("root"), ["docs"]);
}
