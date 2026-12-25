//! Reading items, folders and files.

use std::sync::Arc;

use fdash_application::plugins::{FileSignature, VfsProviderDeclaration};
use fdash_application::ports::VfsProvider as _;
use fdash_application::testing::{InMemoryVfs, TestCore, test_path};
use fdash_application::use_cases::{ContentRange, FileContent, ListDirectoryOptions};
use fdash_domain::{DirectoryListing, DomainError, DomainErrorCode, EntryKind, ProviderId};

use super::support::{Refusing, Setup, code, root, text_of};

fn media(core: &TestCore) -> Vec<Arc<InMemoryVfs>> {
    let media = root(core, "/media").with_capabilities(|can| can.supports_symlinks = true);
    media
        .seed_file("/docs/a.txt", "0123456789")
        .seed_file("/docs/.hidden", "h")
        .seed_file("/b.zip", r#"{"/x.txt": "x"}"#)
        .seed_dir("/docs/sub");
    let (link, file) = (test_path("/media/link"), test_path("/media/docs/a.txt"));
    core.run(media.symlink(&link, &file)).unwrap();
    vec![Arc::new(media)]
}

fn list(
    test: &Setup,
    folder: &str,
    options: ListDirectoryOptions,
) -> Result<DirectoryListing, DomainError> {
    let folder = test_path(folder);
    let listed = test
        .use_cases
        .list_directory
        .execute(&test.owner, &folder, options);
    test.run(listed)
}

fn names(listing: &DirectoryListing) -> Vec<String> {
    let entries = listing.entries.iter();
    let names = entries.map(|entry| entry.path.name().unwrap().to_string());
    names.collect()
}

fn read(
    test: &Setup,
    path: &str,
    range: impl Fn(u64) -> Result<Option<ContentRange>, DomainError> + Send + Sync,
) -> Result<FileContent, DomainError> {
    let path = test_path(path);
    let content = test
        .use_cases
        .read_content
        .execute(&test.owner, &path, &range);
    test.run(content)
}

#[test]
fn reads_an_item_and_says_what_is_missing() {
    let test = Setup::new(media);
    let stat = |path: &str| {
        let path = test_path(path);
        test.run(test.use_cases.stat_entry.execute(&test.owner, &path))
    };
    let entry = stat("/media/docs/a.txt").unwrap();
    assert_eq!((entry.kind, entry.size), (EntryKind::File, Some(10)));
    assert_eq!(code(stat("/media/missing")), DomainErrorCode::NotFound);
}

#[test]
fn lists_a_directory_without_hidden_items_unless_asked() {
    let test = Setup::new(media);
    let shown = |show_hidden| {
        let options = ListDirectoryOptions {
            show_hidden,
            ..ListDirectoryOptions::default()
        };
        let mut names = names(&list(&test, "/media/docs", options).unwrap());
        names.sort();
        names
    };
    assert_eq!(shown(false), ["a.txt", "sub"]);
    assert_eq!(shown(true), [".hidden", "a.txt", "sub"]);
}

#[test]
fn filters_a_listing_by_name_before_paging_across_the_pages_of_the_provider() {
    let test = Setup::new(|core| {
        let media = root(core, "/media").with_page_size(3);
        let folder = "a-folder b c d-my-file e f g MyFolder .my-hidden zz";
        for name in folder.split(' ') {
            media.seed_file(&format!("/big/{name}"), "x");
        }
        vec![Arc::new(media)]
    });
    let list = |options| list(&test, "/media/big", options).unwrap();
    // Unfiltered, the provider's pages come through as they are (hidden entries dropped).
    let first = list(ListDirectoryOptions::default());
    assert_eq!(names(&first), ["MyFolder", "a-folder"]);
    assert!(first.cursor.is_some());

    // "m f" matches on word starts; one page holds at least `limit` matches unless it is the last.
    let page_after = |cursor| {
        list(ListDirectoryOptions {
            filter: Some("m f".to_owned()),
            limit: Some(1),
            cursor,
            ..ListDirectoryOptions::default()
        })
    };
    let page = page_after(None);
    assert_eq!(
        (names(&page), page.cursor.is_some()),
        (vec!["MyFolder".to_owned()], true)
    );
    let rest = page_after(page.cursor);
    assert_eq!(names(&rest), ["d-my-file"]);
    let end = page_after(rest.cursor);
    assert_eq!((names(&end).len(), end.cursor), (0, None));

    // Without a limit the whole folder is read; hidden entries stay hidden unless asked for.
    let whole = |show_hidden| {
        list(ListDirectoryOptions {
            filter: Some("my".to_owned()),
            show_hidden,
            ..ListDirectoryOptions::default()
        })
    };
    let all = whole(false);
    assert_eq!(names(&all), ["MyFolder", "d-my-file"]);
    assert_eq!(all.cursor, None);
    assert_eq!(names(&whole(true)), [".my-hidden", "MyFolder", "d-my-file"]);
}

#[test]
fn refuses_a_listing_whose_cursor_repeats_instead_of_filtering_it_forever() {
    // Pages of nothing: each one leads to itself.
    let test = Setup::new(|core| {
        let media = root(core, "/media").with_page_size(0);
        media.seed_file("/docs/a.txt", "x");
        vec![Arc::new(media)]
    });
    let filtered = ListDirectoryOptions {
        filter: Some("a".to_owned()),
        ..ListDirectoryOptions::default()
    };
    let refused = list(&test, "/media/docs", filtered);
    assert_eq!(code(refused), DomainErrorCode::PluginError);
    // A client that follows the cursor page by page is told as well.
    let first = list(&test, "/media/docs", ListDirectoryOptions::default());
    let next = ListDirectoryOptions {
        cursor: first.unwrap().cursor,
        ..ListDirectoryOptions::default()
    };
    assert!(next.cursor.is_some());
    let next = list(&test, "/media/docs", next);
    assert_eq!(code(next), DomainErrorCode::PluginError);
}

#[test]
fn filters_a_page_of_150_000_entries() {
    let test = Setup::new(|core| {
        let media = root(core, "/media");
        for index in 0..150_000 {
            media.seed_file(&format!("/huge/f{index}"), "");
        }
        vec![Arc::new(media)]
    });
    let options = ListDirectoryOptions {
        filter: Some("f".to_owned()),
        ..ListDirectoryOptions::default()
    };
    let listing = list(&test, "/media/huge", options).unwrap();
    assert_eq!(listing.entries.len(), 150_000);
}

#[test]
fn reads_a_whole_file_or_a_range_checked_against_its_size() {
    let test = Setup::new(media);
    let whole = read(&test, "/media/docs/a.txt", |_| Ok(None)).unwrap();
    assert_eq!(
        (whole.entry.size, whole.size, whole.range),
        (Some(10), 10, None)
    );
    assert_eq!(test.run(text_of(whole.data)), "0123456789");
    let part = read(&test, "/media/docs/a.txt", |size| {
        Ok(Some(ContentRange {
            start: 2,
            end: size,
        }))
    });
    let part = part.unwrap();
    assert_eq!(part.range, Some(ContentRange { start: 2, end: 10 }));
    assert_eq!(test.run(text_of(part.data)), "23456789");
    let refused = read(&test, "/media/docs/a.txt", |_| {
        let message = "Range not satisfiable";
        Err(DomainError::new(DomainErrorCode::ValidationError, message))
    });
    assert_eq!(code(refused), DomainErrorCode::ValidationError);
}

#[test]
fn follows_a_symlink_to_a_file_inside_the_root_and_refuses_directories() {
    let test = Setup::new(media);
    let linked = read(&test, "/media/link", |_| Ok(None)).unwrap();
    assert_eq!(linked.entry.path, test_path("/media/docs/a.txt"));
    assert_eq!(linked.requested_name.to_string(), "link");
    let directory = read(&test, "/media/docs", |_| Ok(None));
    assert_eq!(code(directory), DomainErrorCode::ValidationError);
}

#[test]
fn names_the_root_of_a_path_configured_or_mounted() {
    let test = Setup::new(media);
    let root_of = |path: &str| {
        let path = test_path(path);
        test.run(test.use_cases.get_root.execute(&test.owner, &path))
    };
    assert_eq!(
        root_of("/media/docs/a.txt").unwrap().path,
        test_path("/media")
    );
    let mounted = root_of("/media/b.zip//acme-zip.zip:/").unwrap();
    assert_eq!(mounted.label, *"b.zip");
    let not_an_archive = root_of("/media/docs/a.txt//acme-zip.zip:/x");
    assert_eq!(code(not_an_archive), DomainErrorCode::Unsupported);
    assert_eq!(code(root_of("/unknown")), DomainErrorCode::NotFound);
}

#[test]
fn checks_read_access_on_the_target_of_a_symlink_too() {
    let test = Setup::with(media, |_, deps| {
        deps.access = Arc::new(Refusing(|_, path| path.starts_with("/media/docs")));
    });
    let linked = read(&test, "/media/link", |_| Ok(None));
    assert_eq!(code(linked), DomainErrorCode::PermissionDenied);
}

/// A TAR is told by bytes far behind the end of a small ZIP.
#[test]
fn a_file_shorter_than_the_longest_signature_is_still_told_by_its_own() {
    let test = Setup::with(media, |core, _| {
        let provider = |id: &str, bytes: &[u8], offset| VfsProviderDeclaration {
            provider_id: ProviderId::parse(id).unwrap(),
            plugin_id: "acme".to_owned(),
            label: id.into(),
            extensions: vec![],
            signatures: vec![FileSignature {
                bytes: bytes.to_vec(),
                offset,
            }],
        };
        let mut providers = core.plugins.providers.lock().unwrap();
        providers.push(provider("acme.tar", b"ustar", 257));
        providers.push(provider("acme.json", b"{\"/x", 0));
    });
    let source = test_path("/media/b.zip");
    let choices = test
        .use_cases
        .list_mount_providers
        .execute(&test.owner, &source);
    let choices = test.run(choices).unwrap();
    let offered = choices.on_enter.iter().chain(&choices.open_as);
    let offered: Vec<_> = offered.map(|choice| choice.id.as_str()).collect();
    assert_eq!(offered, ["acme.json"]);
}
