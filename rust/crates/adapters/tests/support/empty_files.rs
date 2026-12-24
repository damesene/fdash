//! Counterpart of `persistentEmptyFiles` in `packages/adapters-node/src/test-support/temp-dir.ts`, with
//! the same folders and marks, so that the tests of both cores read the same files.

#![expect(clippy::expect_used, reason = "a test fails with a panic")]

use std::fs;
use std::path::{Path, PathBuf};

/// A folder of `count` empty files, made once and then kept under `.test-tmp/fixtures/`. Tests must
/// only read it. A mark beside it says that it is complete; an interrupted one is made again.
pub(crate) fn empty_files(count: usize) -> PathBuf {
    let scratch = std::env::var_os("FDASH_TEST_TMPDIR").map_or_else(
        || Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../.test-tmp"),
        PathBuf::from,
    );
    let fixtures = std::path::absolute(scratch.join("fixtures")).expect("a path");
    let folder = fixtures.join(format!("listing-{count}"));
    let mark = fixtures.join(format!("listing-{count}.complete"));
    if fs::read_to_string(&mark).is_ok_and(|made| made == count.to_string()) {
        return folder;
    }
    if folder.exists() {
        fs::remove_dir_all(&folder).expect("the incomplete folder goes");
    }
    fs::create_dir_all(&folder).expect("a folder");
    for index in 0..count {
        fs::write(folder.join(format!("file-{index}.txt")), "").expect("a file");
    }
    fs::write(mark, count.to_string()).expect("a file");
    folder
}
