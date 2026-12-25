//! The time of a file: the same however it is asked, and kept by a copy.

use std::fs::File;
use std::time::{Duration, UNIX_EPOCH};

use fdash_application::ports::{BlockingVfs as _, ReadOptions, WriteOptions};
use fdash_application::testing::test_path;

use crate::folder::{TestFolder, data, list, overwriting};

/// Just below a millisecond, where a floating point number of milliseconds is already the next one.
#[test]
fn is_the_same_however_it_is_asked() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    let below = Duration::from_nanos(100);
    for (time, ms) in [
        (
            UNIX_EPOCH + Duration::from_millis(1_700_000_000_124) - below,
            1_700_000_000_123,
        ),
        (
            UNIX_EPOCH + Duration::from_secs(1_600_000_001) - below,
            1_600_000_000_999,
        ),
        (
            UNIX_EPOCH - Duration::from_millis(1_700_000_000_123) - below,
            -1_700_000_000_124,
        ),
    ] {
        let file = File::options()
            .write(true)
            .open(folder.path("root/docs/a.txt"));
        file.unwrap().set_modified(time).unwrap();
        let path = test_path("/media/docs/a.txt");
        let listed = list(&vfs, "/media/docs").first().unwrap().mtime_ms;
        let now = ReadOptions {
            now: true,
            ..ReadOptions::default()
        };
        let opened = vfs.read(&path, now).unwrap().opened.unwrap().mtime_ms;
        let found = vfs.stat(&path).unwrap().mtime_ms;
        assert_eq!([listed, opened, found], [ms; 3]);
    }
}

#[test]
fn is_kept_by_a_copy() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    for ms in [
        1_700_000_000_001,
        1_700_000_000_123,
        1_700_000_000_000,
        -1,
        -1_500,
        -86_400_000,
        -1_234_567_891,
    ] {
        let path = test_path(&format!("/media/copy{ms}"));
        let options = WriteOptions {
            mtime_ms: Some(ms),
            ..WriteOptions::default()
        };
        vfs.write(&path, &mut data("content"), &options).unwrap();
        assert_eq!(vfs.stat(&path).unwrap().mtime_ms, ms);
    }
}

#[test]
fn is_kept_by_a_copy_that_replaces_a_file() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    let path = test_path("/media/docs/a.txt");
    let options = WriteOptions {
        mtime_ms: Some(-1_500),
        ..overwriting(true)
    };
    vfs.write(&path, &mut data("content"), &options).unwrap();
    assert_eq!(folder.text("root/docs/a.txt"), "content");
    assert_eq!(vfs.stat(&path).unwrap().mtime_ms, -1_500);
}
