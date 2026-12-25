//! Counterpart of the listings in `packages/adapters-node/src/vfs/local-vfs-provider.test.ts`.

use std::fs::{self, OpenOptions};
use std::io::Write as _;
use std::sync::Arc;
use std::sync::atomic::{AtomicI64, Ordering};

use fdash_application::ports::{BlockingVfs as _, CancelSource, Clock, ListOptions};
use fdash_application::testing::test_path;
use fdash_domain::{DomainErrorCode as Code, Entry, EntryKind};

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
        self.elapsed()
    }

    fn elapsed(&self) -> i64 {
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

/// Cancels when it is read for the second time: after the first items of a listing were looked up.
#[derive(Debug, Default)]
struct CancellingClock {
    reads: AtomicI64,
    source: CancelSource,
}

impl Clock for CancellingClock {
    fn now(&self) -> i64 {
        0
    }

    fn elapsed(&self) -> i64 {
        if self.reads.fetch_add(1, Ordering::Relaxed) == 1 {
            self.source.cancel();
        }
        0
    }
}

/// NTFS writes the size and the times into the folder late, so they must not be taken from there: for a
/// file changed by its other name, one that is still open, and a folder with a new item.
#[test]
fn lists_sizes_and_times_that_the_folder_does_not_have_yet() {
    let folder = TestFolder::new();
    folder.file("root/items/linked", "12345");
    folder.folder("root/items/sub");
    folder.folder("elsewhere");
    let old = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000);
    let set_old = |path: &str| {
        let mut options = OpenOptions::new();
        options.write(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt as _;
            // FILE_WRITE_ATTRIBUTES, FILE_FLAG_BACKUP_SEMANTICS: also for a folder.
            options.access_mode(0x100).custom_flags(0x0200_0000);
        }
        #[cfg(unix)]
        if folder.path(path).is_dir() {
            options.write(false).read(true);
        }
        let item = options.open(folder.path(path)).unwrap();
        item.set_modified(old).unwrap();
    };
    set_old("root/items/linked");
    set_old("root/items/sub");
    let other_name = folder.path("elsewhere/other");
    fs::hard_link(folder.path("root/items/linked"), &other_name).unwrap();

    let mut changed = OpenOptions::new().append(true).open(other_name).unwrap();
    changed.write_all(b"67890").unwrap();
    drop(changed);
    folder.file("root/items/sub/new", "");
    let mut growing = fs::File::create(folder.path("root/items/growing")).unwrap();
    growing.write_all(&[1; 5_000]).unwrap();

    let vfs = folder.root();
    // First the listing: opening an item brings its record in the folder up to date.
    let listed = list(&vfs, "/media/items");
    let of = |entry: &Entry| (entry.path.name().unwrap().to_string(), entry.size);
    let expected = [
        ("growing".into(), Some(5_000)),
        ("linked".into(), Some(10)),
        ("sub".into(), None),
    ];
    assert_eq!(listed.iter().map(of).collect::<Vec<_>>(), expected);
    for entry in listed {
        assert!(entry.mtime_ms > 1_000_000_000, "{}", entry.path);
        assert_eq!(entry.mtime_ms, vfs.stat(&entry.path).unwrap().mtime_ms);
    }
    drop(growing);
}

/// More items than several threads look up as one watched call.
#[test]
fn lists_a_folder_of_many_items_completely_and_can_be_cancelled_meanwhile() {
    let folder = TestFolder::new();
    folder.folder("root/many");
    let names: Vec<_> = (0..4_500).map(|index| format!("{index:04}")).collect();
    for (name, size) in names.iter().zip((0..10).cycle()) {
        fs::write(folder.path("root/many").join(name), vec![0; size]).unwrap();
    }
    let entries = list(&folder.root(), "/media/many");
    assert_eq!(names_of(&entries), names);
    let sizes = entries.iter().map(|entry| entry.size.unwrap());
    assert!(sizes.eq((0..10).cycle().take(names.len())));

    let clock = Arc::new(CancellingClock::default());
    let options = ListOptions {
        signal: Some(clock.source.signal()),
        ..ListOptions::default()
    };
    let vfs = folder.root_with(clock, |_| ());
    let listed = vfs.list(&test_path("/media/many"), &options);
    assert_eq!(code(listed), Some(Code::Cancelled));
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
    let folder = TestFolder::new();
    let root = folder.root();
    let free = root.free_space(&test_path("/media/docs")).unwrap();
    assert!(free.unwrap() > 0);
    let missing = root.free_space(&test_path("/media/none"));
    assert_eq!(code(missing), Some(Code::NotFound));
}
