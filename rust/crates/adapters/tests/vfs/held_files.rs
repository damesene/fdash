//! On Windows, a program that has a file open may refuse that it is replaced.

use std::fs::{self, File};
use std::os::windows::fs::OpenOptionsExt as _;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use fdash_adapters::plugins::mapping::to_runtime_error;
use fdash_application::ports::{BlockingVfs as _, ReadOptions, RenameOptions};
use fdash_application::testing::test_path;
use fdash_contracts::plugin_runtime::ErrorCode;
use fdash_domain::{DomainError, DomainErrorCode as Code};

use crate::folder::{TestFolder, code, data, overwriting};

/// `FILE_SHARE_READ | FILE_SHARE_WRITE`: others may read and write, but not replace or remove.
const NOT_REPLACEABLE: u32 = 3;
/// Well below the time for which a rename is tried again.
const A_MOMENT: Duration = Duration::from_millis(150);

fn hold(folder: &TestFolder, path: &str) -> File {
    let mut options = File::options();
    options.read(true).share_mode(NOT_REPLACEABLE);
    options.open(folder.path(path)).unwrap()
}

fn let_go_after_a_moment(held: File) -> JoinHandle<()> {
    thread::spawn(move || {
        thread::sleep(A_MOMENT);
        drop(held);
    })
}

fn overwrite(folder: &TestFolder) -> Result<(), DomainError> {
    let path = test_path("/media/docs/a.txt");
    let mut new = data("new");
    folder.root().write(&path, &mut new, &overwriting(true))
}

fn move_b_to_a(folder: &TestFolder, overwrite: bool) -> Result<(), DomainError> {
    let [from, to] = ["/media/docs/b.txt", "/media/docs/a.txt"].map(test_path);
    let options = RenameOptions {
        overwrite,
        confine_to: None,
    };
    folder.root().rename(&from, &to, &options)
}

#[test]
fn a_file_held_for_a_moment_is_replaced() {
    let folder = TestFolder::new();
    let held = let_go_after_a_moment(hold(&folder, "root/docs/a.txt"));
    overwrite(&folder).unwrap();
    held.join().unwrap();
    assert_eq!(folder.text("root/docs/a.txt"), "new");

    for name in ["a.txt", "b.txt"] {
        folder.file("root/docs/b.txt", "moved");
        let held = let_go_after_a_moment(hold(&folder, &format!("root/docs/{name}")));
        move_b_to_a(&folder, true).unwrap();
        held.join().unwrap();
        assert_eq!(folder.text("root/docs/a.txt"), "moved");
        assert_eq!(folder.names("root/docs"), ["a.txt"]);
    }
}

#[test]
fn a_file_held_on_stays_and_the_error_is_told() {
    let folder = TestFolder::new();
    folder.file("root/docs/b.txt", "b");
    let held = hold(&folder, "root/docs/a.txt");
    assert_eq!(code(overwrite(&folder)), Some(Code::IoError));
    assert_eq!(code(move_b_to_a(&folder, true)), Some(Code::IoError));
    drop(held);
    assert_eq!(folder.text("root/docs/a.txt"), "a");
    assert_eq!(folder.names("root/docs"), ["a.txt", "b.txt"]);
}

/// `ERROR_SHARING_VIOLATION`, as a program causes it that shares its file with nobody.
#[test]
fn a_plugin_that_reads_a_file_held_alone_hears_that_it_is_busy() {
    let folder = TestFolder::new();
    let mut alone = File::options();
    alone.read(true).share_mode(0);
    let _held = alone.open(folder.path("root/docs/a.txt")).unwrap();
    let path = test_path("/media/docs/a.txt");
    let read = folder.root().read(&path, ReadOptions::default());
    let error = read.map(|_| ()).unwrap_err();
    assert_eq!(to_runtime_error(&error).code, ErrorCode::Busy);
}

#[test]
fn nothing_is_replaced_without_overwrite_also_when_it_is_held() {
    let folder = TestFolder::new();
    folder.file("root/docs/b.txt", "b");
    let held = let_go_after_a_moment(hold(&folder, "root/docs/a.txt"));
    let moved = move_b_to_a(&folder, false);
    held.join().unwrap();
    assert_eq!(code(moved), Some(Code::AlreadyExists));
    assert_eq!(folder.text("root/docs/a.txt"), "a");
}

/// Windows refuses this without any program that holds the file, so waiting would not help.
#[test]
fn a_read_only_file_is_not_replaced() {
    let folder = TestFolder::new();
    let file = folder.path("root/docs/a.txt");
    let writable = fs::metadata(&file).unwrap().permissions();
    let mut read_only = writable.clone();
    read_only.set_readonly(true);
    fs::set_permissions(&file, read_only).unwrap();
    assert_eq!(code(overwrite(&folder)), Some(Code::PermissionDenied));
    fs::set_permissions(&file, writable).unwrap();
    assert_eq!(folder.text("root/docs/a.txt"), "a");
}
