//! Counterpart of the listings in `packages/adapters-node/src/vfs/local-vfs-provider.test.ts`.

use std::sync::Arc;
use std::sync::atomic::{AtomicI64, Ordering};

use fdash_application::ports::{BlockingVfs as _, CancelSource, Clock, ListOptions};
use fdash_application::testing::test_path;
use fdash_domain::{DomainErrorCode as Code, EntryKind};

use crate::folder::{TestFolder, code, list, names_of};

/// Moves on by so many milliseconds each time it is read.
#[derive(Debug)]
pub(crate) struct TickingClock {
    now: AtomicI64,
    step: i64,
}

impl TickingClock {
    pub(crate) fn new(step: i64) -> Arc<Self> {
        let now = AtomicI64::new(0);
        Arc::new(Self { now, step })
    }
}

impl Clock for TickingClock {
    fn now(&self) -> i64 {
        self.now.fetch_add(self.step, Ordering::Relaxed)
    }
}

#[test]
fn lists_a_folder_with_kinds_sizes_and_hidden_flags_in_a_stable_order() {
    let folder = TestFolder::new();
    folder.file("root/.hidden", "");
    folder.file("root/Movie.mkv", "0123456789");
    let vfs = folder.root();
    let entries = list(&vfs, "/media");
    let of = entries.iter().map(|entry| {
        let name = entry.path.name().unwrap().to_string();
        (name, entry.kind, entry.size, entry.is_hidden)
    });
    let expected = [
        (".hidden".into(), EntryKind::File, Some(0), true),
        ("Movie.mkv".into(), EntryKind::File, Some(10), false),
        ("docs".into(), EntryKind::Directory, None, false),
    ];
    assert_eq!(of.collect::<Vec<_>>(), expected);
    assert_eq!(list(&vfs, "/media"), entries);
    let movie = vfs.stat(&test_path("/media/Movie.mkv")).unwrap();
    assert_eq!(movie.mode.is_some(), cfg!(unix));
    assert!(movie.identity.is_some());
}

/// As Node does: a character above U+FFFF comes before U+E000 to U+FFFF, by bytes it would not.
#[test]
fn lists_names_in_the_order_of_their_utf_16_units() {
    let folder = TestFolder::new();
    for name in ["\u{ff5e}", "\u{1f600}", "b", "\u{e9}", "C"] {
        folder.file(&format!("root/names/{name}"), "");
    }
    let names = names_of(&list(&folder.root(), "/media/names"));
    assert_eq!(names, ["C", "b", "\u{e9}", "\u{1f600}", "\u{ff5e}"]);
}

#[test]
fn lists_a_large_folder_completely_also_on_a_slow_disk() {
    let folder = TestFolder::new();
    for index in 0..200 {
        folder.file(&format!("root/many/{index:03}"), "");
    }
    // By this clock each look at a file takes much longer than on a fast disk.
    for step in [0, 1_000] {
        let vfs = folder.root_with(TickingClock::new(step), |_| ());
        let names = names_of(&list(&vfs, "/media/many"));
        let expected: Vec<_> = (0..200).map(|index| format!("{index:03}")).collect();
        assert_eq!(names, expected);
    }
}

#[cfg(unix)]
#[test]
fn keeps_names_that_are_not_valid_utf_8_byte_for_byte() {
    use std::ffi::OsStr;
    use std::os::unix::ffi::OsStrExt as _;

    let folder = TestFolder::new();
    let file = folder
        .path("root/docs")
        .join(OsStr::from_bytes(b"f\xff:.txt"));
    std::fs::write(file, "bytes").unwrap();
    let vfs = folder.root();
    let entries = list(&vfs, "/media/docs");
    let found = entries.last().unwrap();
    assert_eq!(found.path.name().unwrap().as_bytes(), b"f\xff:.txt");
    assert_eq!(vfs.stat(&found.path).unwrap().size, Some(5));
}

#[test]
fn refuses_names_the_platform_cannot_store_instead_of_treating_them_as_separators() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    let refused = if cfg!(windows) {
        &["docs/a.txt", "docs\\a.txt", "a:b", "CON", "x."][..]
    } else {
        &["docs/a.txt"]
    };
    for name in refused {
        let name = fdash_domain::EntryName::parse(name).unwrap();
        let path = test_path("/media").child(&name);
        assert_eq!(code(vfs.stat(&path)), Some(Code::InvalidName), "{path}");
    }
}

#[test]
fn refuses_paths_of_another_root_and_reports_missing_items() {
    let folder = TestFolder::new();
    let vfs = folder.root();
    let list = |path| code(vfs.list(&test_path(path), &ListOptions::default()));
    assert_eq!(list("/backup"), Some(Code::ValidationError));
    assert_eq!(list("/media/docs/a.txt"), Some(Code::NotADirectory));
    assert_eq!(list("/media/nope"), Some(Code::NotFound));
    let missing = vfs.stat(&test_path("/media/nope"));
    assert_eq!(code(missing), Some(Code::NotFound));
}

#[test]
fn stops_a_cancelled_listing() {
    let folder = TestFolder::new();
    let source = CancelSource::new();
    source.cancel();
    let options = ListOptions {
        signal: Some(source.signal()),
        ..ListOptions::default()
    };
    let listed = folder.root().list(&test_path("/media"), &options);
    assert_eq!(code(listed), Some(Code::Cancelled));
}

#[test]
fn tells_the_free_space() {
    let free = TestFolder::new().root().free_space().unwrap();
    assert!(free.unwrap() > 0);
}
