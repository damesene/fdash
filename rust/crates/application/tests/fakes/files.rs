//! `InMemoryVfs` as the server sees it.

use std::sync::Arc;

use fdash_application::ports::{
    ByteRange, CancelSource, ListOptions, ReadOptions, RenameOptions, VfsProvider, WriteOptions,
    byte_source,
};
use fdash_application::testing::{FakeClock, InMemoryVfs, run, test_path};
use fdash_domain::{DomainError, DomainErrorCode, Entry, EntryKind, VfsPath};
use futures_util::TryStreamExt as _;

pub(crate) fn media(path: &str) -> VfsPath {
    test_path(&format!("/media{path}"))
}

pub(crate) fn code<T>(result: Result<T, DomainError>) -> Option<DomainErrorCode> {
    result.err().map(|error| error.code)
}

pub(crate) fn empty() -> InMemoryVfs {
    InMemoryVfs::new(&media(""), Arc::new(FakeClock::new(1000)))
}

fn movies() -> InMemoryVfs {
    let vfs = empty();
    vfs.seed_file("/Movies/a.mkv", "abcdef").seed_dir("/Empty");
    vfs
}

pub(crate) fn write(
    vfs: &dyn VfsProvider,
    path: &str,
    text: &'static str,
    options: WriteOptions,
) -> Option<DomainErrorCode> {
    code(run(vfs.write(
        &media(path),
        &mut byte_source(text),
        options,
    )))
}

pub(crate) fn overwrite(overwrite: bool) -> WriteOptions {
    WriteOptions {
        overwrite,
        ..WriteOptions::default()
    }
}

fn rename(vfs: &dyn VfsProvider, from: &str, to: &str) -> Option<DomainErrorCode> {
    let options = RenameOptions::default();
    code(run(vfs.rename(&media(from), &media(to), options)))
}

fn read(vfs: &dyn VfsProvider, range: Option<ByteRange>) -> Result<String, DomainError> {
    let options = ReadOptions {
        range,
        ..ReadOptions::default()
    };
    let content = run(vfs.read(&media("/Movies/a.mkv"), options)).unwrap();
    let parts: Vec<_> = run(content.data.try_collect())?;
    Ok(String::from_utf8(parts.concat()).unwrap())
}

fn entries(vfs: &dyn VfsProvider) -> Vec<Entry> {
    run(vfs.list(&media(""), ListOptions::default()))
        .unwrap()
        .entries
}

#[test]
fn lists_children_with_kinds_sizes_hidden_flags_and_child_counts() {
    let vfs = movies();
    vfs.seed_file("/.hidden", "x")
        .seed_file("/Movies/.hidden", "x")
        .seed_dir("/Movies/Sub");
    let listed = entries(&vfs);
    let summary: Vec<_> = listed
        .iter()
        .map(|entry| {
            let name = entry.path.name().unwrap().as_str().unwrap();
            let counts = (entry.size, entry.child_count);
            (name, entry.kind, counts, entry.is_hidden)
        })
        .collect();
    assert_eq!(
        summary,
        [
            (".hidden", EntryKind::File, (Some(1), None), true),
            ("Empty", EntryKind::Directory, (None, Some(0)), false),
            ("Movies", EntryKind::Directory, (None, Some(3)), false),
        ]
    );
}

#[test]
fn reports_what_is_missing_no_directory_or_in_another_root() {
    let vfs = movies();
    let list = |path: &str| code(run(vfs.list(&media(path), ListOptions::default())));
    assert_eq!(list("/nope"), Some(DomainErrorCode::NotFound));
    assert_eq!(list("/Movies/a.mkv"), Some(DomainErrorCode::NotADirectory));
    let elsewhere = run(VfsProvider::stat(&vfs, &test_path("/backup/x")));
    assert_eq!(code(elsewhere), Some(DomainErrorCode::OutsideRoot));
}

#[test]
fn honours_a_cancelled_signal() {
    let source = CancelSource::new();
    source.cancel();
    let options = ListOptions {
        signal: Some(source.signal()),
        ..ListOptions::default()
    };
    let listed = run(VfsProvider::list(&movies(), &media(""), options));
    assert_eq!(code(listed), Some(DomainErrorCode::Cancelled));
}

#[test]
fn pages_a_folder_by_name_when_told_to() {
    let vfs = movies().with_page_size(2);
    vfs.seed_file("/a", "").seed_file("/b", "");
    let page = |cursor: Option<String>| {
        let options = ListOptions {
            cursor,
            ..ListOptions::default()
        };
        run(VfsProvider::list(&vfs, &media(""), options))
    };
    let first = page(None).unwrap();
    assert_eq!(first.entries.len(), 2);
    let second = page(first.cursor).unwrap();
    assert_eq!((second.entries.len(), second.cursor), (2, None));
    let unknown = page(Some("99".to_owned()));
    assert_eq!(code(unknown), Some(DomainErrorCode::ValidationError));
}

#[test]
fn reads_whole_files_and_ranges_and_fails_past_the_end() {
    let vfs = movies();
    let range = |start, end| read(&vfs, Some(ByteRange { start, end }));
    assert_eq!(read(&vfs, None), Ok("abcdef".to_owned()));
    assert_eq!(range(2, Some(4)), Ok("cd".to_owned()));
    assert_eq!(range(4, None), Ok("ef".to_owned()));
    assert_eq!(code(range(4, Some(9))), Some(DomainErrorCode::IoError));
}

#[test]
fn creates_directories_once_and_needs_an_existing_parent() {
    let vfs = movies();
    let mkdir = |path: &str| code(run(VfsProvider::mkdir(&vfs, &media(path), None)));
    assert_eq!(mkdir("/New"), None);
    assert_eq!(mkdir("/New"), Some(DomainErrorCode::AlreadyExists));
    assert_eq!(mkdir("/Missing/child"), Some(DomainErrorCode::NotFound));
}

#[test]
fn writes_files_and_overwrites_only_when_asked() {
    let vfs = movies();
    let exists = Some(DomainErrorCode::AlreadyExists);
    assert_eq!(
        write(&vfs, "/Movies/a.mkv", "new", overwrite(false)),
        exists
    );
    assert_eq!(vfs.read_text("/Movies/a.mkv").as_deref(), Some("abcdef"));
    assert_eq!(write(&vfs, "/Movies/a.mkv", "new", overwrite(true)), None);
    assert_eq!(vfs.read_text("/Movies/a.mkv").as_deref(), Some("new"));
    assert_eq!(write(&vfs, "/Empty", "x", overwrite(true)), exists);
}

#[test]
fn renames_keeps_content_and_refuses_cycles() {
    let vfs = movies();
    let cycle = Some(DomainErrorCode::Cycle);
    assert_eq!(rename(&vfs, "/Movies", "/Movies/sub"), cycle);
    let identity = || run(VfsProvider::stat(&vfs, &media("/Empty/b.mkv")));
    assert_eq!(rename(&vfs, "/Movies/a.mkv", "/Empty/b.mkv"), None);
    assert!(!vfs.exists("/Movies/a.mkv"));
    assert_eq!(vfs.read_text("/Empty/b.mkv").as_deref(), Some("abcdef"));
    let before = identity().unwrap();
    assert_eq!(rename(&vfs, "/Empty/b.mkv", "/Empty/b.mkv"), None);
    assert_eq!(identity(), Ok(before));
    vfs.seed_file("/Empty/c.mkv", "c");
    let taken = rename(&vfs, "/Empty/b.mkv", "/Empty/c.mkv");
    assert_eq!(taken, Some(DomainErrorCode::AlreadyExists));
}

#[test]
fn removes_files_and_full_directories_only_when_recursive() {
    let vfs = movies();
    let remove = |recursive| code(run(VfsProvider::remove(&vfs, &media("/Movies"), recursive)));
    assert_eq!(remove(false), Some(DomainErrorCode::IoError));
    assert_eq!(remove(true), None);
    assert!(!vfs.exists("/Movies/a.mkv"));
    assert_eq!(remove(true), Some(DomainErrorCode::NotFound));
}
