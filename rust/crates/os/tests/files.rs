//! No counterpart: `fdash_os::fs` on real folders.

#![expect(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "the test sets up and looks at real files"
)]

use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use fdash_os::fs::{FileTime, Folder, ItemKind, ItemLooks, ResolveError, Root};
use tempfile::TempDir;

fn names(of: &[&str]) -> Vec<OsString> {
    of.iter().map(OsString::from).collect()
}

fn folder_of(dir: &TempDir) -> Folder {
    Root::open(dir.path()).unwrap().folder(&[]).unwrap()
}

/// Makes a link to a folder; on Windows a junction, which needs no privilege.
fn link_folder(target: &Path, link: &Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
    #[cfg(windows)]
    {
        let made = std::process::Command::new("cmd")
            .args(["/d", "/c", "mklink", "/J"])
            .args([link, target])
            .output()
            .unwrap();
        assert!(made.status.success());
    }
}

#[cfg(windows)]
#[test]
fn tells_which_drives_there_are_and_what_is_on_one() {
    use std::path::{Component, Prefix};
    // Only the drive this test works on is asked: another one may have to spin up.
    let here = std::env::current_dir().unwrap();
    let Some(Component::Prefix(prefix)) = here.components().next() else {
        panic!("{here:?} has no drive");
    };
    let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else {
        panic!("{here:?} is on no drive");
    };
    let letters = fdash_os::fs::drive_letters();
    assert!(letters.contains(&char::from(letter)), "{letters:?}");
    let root = format!(r"{}:\", char::from(letter));
    let volume = fdash_os::fs::volume_at(Path::new(&root)).unwrap().unwrap();
    assert!(volume.writable);
    // One number, whichever folder of the drive is opened.
    let below = fdash_os::fs::Root::open(&here).unwrap().device().unwrap();
    assert_eq!(volume.device, Some(below));
    let free = ('A'..='Z')
        .find(|letter| !letters.contains(letter))
        .unwrap();
    let missing = fdash_os::fs::volume_at(Path::new(&format!(r"{free}:\")));
    assert_eq!(missing.unwrap(), None);
}

#[test]
fn makes_reads_renames_and_removes_items() {
    let dir = TempDir::new().unwrap();
    let folder = folder_of(&dir);
    let (a, b, sub) = (OsStr::new("a.txt"), OsStr::new("b.txt"), OsStr::new("sub"));

    let mut file = folder.create_file(a).unwrap();
    file.write(b"con").unwrap();
    file.write(b"tent").unwrap();
    file.set_modified(FileTime::from_ms(-1_501)).unwrap();
    file.sync().unwrap();
    assert_eq!(file.stats().unwrap().size, 7);
    file.close().unwrap();
    let again = folder.create_file(a).unwrap_err();
    assert_eq!(again.kind(), ErrorKind::AlreadyExists);

    let stats = folder.stats_of(a).unwrap();
    assert_eq!((stats.kind, stats.size), (ItemKind::File, 7));
    assert_eq!((stats.modified.floor_ms(), stats.links), (-1_501, 1));

    folder.make_folder(sub).unwrap();
    let inner = folder.folder(sub).unwrap();
    folder.rename(a, &inner, b, false).unwrap();
    assert_eq!(folder.names().unwrap(), ["sub"]);
    assert!(inner.stats_of(b).unwrap().is_same_item(&stats));
    let full = folder.remove_folder(sub).unwrap_err();
    assert_eq!(full.kind(), ErrorKind::DirectoryNotEmpty);

    let root = Root::open(dir.path()).unwrap();
    let file = root.file(&names(&["sub", "b.txt"])).unwrap();
    let mut buffer = [0; 16];
    assert_eq!(file.read_at(&mut buffer, 3).unwrap(), 4);
    assert_eq!(buffer.first_chunk(), Some(b"tent"));
    assert_eq!(file.read_at(&mut buffer, 7).unwrap(), 0);
    drop(file);

    inner.file_to_sync(b).unwrap().sync().unwrap();
    inner.sync().unwrap();
    inner.remove_file(b).unwrap();
    folder.remove_folder(sub).unwrap();
    assert_eq!(folder.names().unwrap(), Vec::<OsString>::new());
    assert!(folder.free_space().unwrap() > 0);
}

#[test]
fn replaces_a_file_only_when_asked() {
    let dir = TempDir::new().unwrap();
    fs::write(dir.path().join("a"), "a").unwrap();
    fs::write(dir.path().join("b"), "b").unwrap();
    let folder = folder_of(&dir);
    let (a, b) = (OsStr::new("a"), OsStr::new("b"));
    let refused = folder.rename(a, &folder, b, false).unwrap_err();
    assert_eq!(refused.kind(), ErrorKind::AlreadyExists);
    // Also while it is open.
    let open = Root::open(dir.path()).unwrap().file(&names(&["b"]));
    folder.rename(a, &folder, b, true).unwrap();
    drop(open);
    assert_eq!(fs::read(dir.path().join("b")).unwrap(), b"a");
    assert_eq!(folder.names().unwrap(), ["b"]);
}

#[test]
fn lists_many_items_and_stops_when_told() {
    let dir = TempDir::new().unwrap();
    for index in 0..2_000 {
        let name = format!("a name of some length {index}.txt");
        fs::write(dir.path().join(name), "").unwrap();
    }
    let folder = folder_of(&dir);
    let mut listed = folder.names().unwrap();
    listed.sort();
    listed.dedup();
    assert_eq!(listed.len(), 2_000);
    let mut seen = 0;
    let count = |_: &OsStr| {
        seen += 1;
        if seen == 10 {
            std::ops::ControlFlow::Break(())
        } else {
            std::ops::ControlFlow::Continue(())
        }
    };
    folder.for_each_name(count).unwrap();
    assert_eq!(seen, 10);
}

#[test]
fn follows_links_only_inside_the_root() {
    let dir = TempDir::new().unwrap();
    let root_path = dir.path().join("root");
    fs::create_dir_all(root_path.join("real/deep")).unwrap();
    fs::create_dir(dir.path().join("outside")).unwrap();
    fs::write(root_path.join("real/a.txt"), "inside").unwrap();
    fs::write(dir.path().join("outside/secret"), "secret").unwrap();
    link_folder(&root_path.join("real"), &root_path.join("in"));
    link_folder(&dir.path().join("outside"), &root_path.join("out"));
    link_folder(&dir.path().join("missing"), &root_path.join("dangling"));

    let root = Root::open(&root_path).unwrap();
    // An absolute link that leads back into the root is followed.
    assert_eq!(
        root.folder(&names(&["in"])).unwrap().names().unwrap().len(),
        2
    );
    assert!(root.file(&names(&["in", "a.txt"])).is_ok());
    let real = root.real_names(&names(&["in", "deep"])).unwrap();
    assert_eq!(real, ["real", "deep"]);
    // Nothing tells what exists outside.
    for path in [
        &["out"][..],
        &["out", "secret"],
        &["out", "none"],
        &["dangling"],
    ] {
        let outside = root.file(&names(path)).unwrap_err();
        assert!(matches!(outside, ResolveError::Outside), "{path:?}");
        let outside = root.folder(&names(path)).unwrap_err();
        assert!(matches!(outside, ResolveError::Outside), "{path:?}");
    }
    let missing = root.folder(&names(&["real", "none"])).unwrap_err();
    assert!(matches!(missing, ResolveError::Io(error) if error.kind() == ErrorKind::NotFound));
    let file = root.folder(&names(&["real", "a.txt"])).unwrap_err();
    assert!(matches!(file, ResolveError::Io(error) if error.kind() == ErrorKind::NotADirectory));

    // By its own name a link is a link, never a folder.
    let folder = root.folder(&[]).unwrap();
    let link = folder.stats_of(OsStr::new("in")).unwrap();
    assert_eq!(link.kind, ItemKind::Link);
    let entered = folder.folder(OsStr::new("in")).unwrap_err();
    assert_eq!(entered.kind(), ErrorKind::NotADirectory);
    folder.remove_file(OsStr::new("in")).unwrap();
    assert!(root_path.join("real/a.txt").exists());
}

#[test]
fn the_lineage_begins_with_the_folder_and_goes_up() {
    let dir = TempDir::new().unwrap();
    fs::create_dir_all(dir.path().join("a/b")).unwrap();
    let root = Root::open(dir.path()).unwrap();
    let lineage = root.folder(&names(&["a", "b"])).unwrap().lineage().unwrap();
    let above = root.folder(&names(&["a"])).unwrap().lineage().unwrap();
    assert!(above.len() > 1);
    let ids = |stats: &[fdash_os::fs::Stats]| -> Vec<u64> {
        stats.iter().map(|stats| stats.inode).collect()
    };
    assert_eq!(ids(&lineage).get(1..), Some(&ids(&above)[..]));
}

/// The numbers of an identity are those of Node: a step recorded by one core is known to the other.
#[test]
fn identities_and_times_are_those_of_node() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("a.txt");
    fs::write(&path, "a").unwrap();
    let script = "const s = require('node:fs').lstatSync(process.argv[1], { bigint: true });\
        console.log([s.dev, s.ino, s.mtimeNs, s.ctimeNs, s.birthtimeNs, s.nlink].join(' '))";
    let said = std::process::Command::new("node")
        .args([OsStr::new("-e"), OsStr::new(script), path.as_os_str()])
        .output()
        .unwrap();
    let stats = folder_of(&dir).stats_of(OsStr::new("a.txt")).unwrap();
    let created = stats.created.unwrap();
    let ours = format!(
        "{} {} {} {} {} {}",
        stats.device,
        stats.inode,
        stats.modified.nanos(),
        stats.changed.nanos(),
        created.nanos(),
        stats.links
    );
    assert_eq!(String::from_utf8(said.stdout).unwrap().trim(), ours);
}

/// Asserts that a quick look at `name` tells of the link itself, as opening it does.
fn assert_look_at_link(folder: &Folder, name: &str) {
    let look = ItemLooks::new(folder).look(OsStr::new(name)).unwrap();
    assert_eq!(look.kind, ItemKind::Link, "{name}");
    assert_eq!(look, folder.stats_of(OsStr::new(name)).unwrap().look());
}

#[test]
fn a_quick_look_tells_the_same_as_an_opened_item() {
    let dir = TempDir::new().unwrap();
    let elsewhere = TempDir::new().unwrap();
    fs::write(dir.path().join("file"), "content").unwrap();
    fs::create_dir(dir.path().join("folder")).unwrap();
    link_folder(elsewhere.path(), &dir.path().join("link"));
    let folder = folder_of(&dir);
    let looks = ItemLooks::new(&folder);
    let kinds = [
        ("file", ItemKind::File),
        ("folder", ItemKind::Folder),
        ("link", ItemKind::Link),
    ];
    for (name, kind) in kinds {
        let look = looks.look(OsStr::new(name)).unwrap();
        assert_eq!(look.kind, kind);
        assert_eq!(look, folder.stats_of(OsStr::new(name)).unwrap().look());
    }
    let missing = looks.look(OsStr::new("missing")).unwrap_err();
    assert_eq!(missing.kind(), ErrorKind::NotFound);
}

/// The query by name on Windows has no option not to follow a link, and its documentation does not say.
#[test]
fn a_quick_look_never_follows_a_link() {
    let dir = TempDir::new().unwrap();
    let elsewhere = TempDir::new().unwrap();
    let gone = elsewhere.path().join("gone");
    fs::create_dir(&gone).unwrap();
    link_folder(elsewhere.path(), &dir.path().join("to-folder"));
    link_folder(&gone, &dir.path().join("to-nothing"));
    fs::remove_dir(&gone).unwrap();
    let folder = folder_of(&dir);
    assert_look_at_link(&folder, "to-folder");
    assert_look_at_link(&folder, "to-nothing");
}

/// A symbolic link to a folder that every Windows has: making one needs a right.
#[cfg(windows)]
#[test]
fn a_quick_look_never_follows_the_symbolic_link_of_windows_itself() {
    let users = Root::open(Path::new("C:\\Users")).unwrap();
    assert_look_at_link(&users.folder(&[]).unwrap(), "All Users");
}

#[test]
fn a_quick_look_never_follows_a_symbolic_link_to_a_file() {
    let dir = TempDir::new().unwrap();
    fs::write(dir.path().join("file"), "content").unwrap();
    let link = dir.path().join("link");
    #[cfg(unix)]
    std::os::unix::fs::symlink("file", link).unwrap();
    #[cfg(windows)]
    if let Err(error) = std::os::windows::fs::symlink_file("file", link) {
        // ERROR_PRIVILEGE_NOT_HELD: this user may make none. CI may.
        assert_eq!(error.raw_os_error(), Some(1314));
        return;
    }
    assert_look_at_link(&folder_of(&dir), "link");
}
