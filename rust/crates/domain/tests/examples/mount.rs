//! Paths in mounts: structure, text form, depth and lineage.

use fdash_domain::{MAX_MOUNT_DEPTH, MountSpec, VfsPath, mount_chain, path_lineage};

use crate::support::{media, name, names, path, provider_id, texts};

fn open_zip(source: VfsPath) -> Option<VfsPath> {
    let provider_id = provider_id("acme-zip.zip");
    VfsPath::mount_root(MountSpec {
        source,
        provider_id,
    })
    .ok()
}

#[test]
fn keep_the_configured_root_the_mount_and_the_segments_as_structure() {
    let root = open_zip(path("/media/a/b.zip")).expect("an archive can be opened");
    let file = root.child(&name("x.txt"));
    assert_eq!(file.root_id(), &media());
    let source = file.mount().map(|mount| mount.source.to_string());
    assert_eq!(source.as_deref(), Some("/media/a/b.zip"));
    assert_eq!(file.segments(), names(&["x.txt"]));
    assert_eq!(file.root_key().as_str(), "/media/a/b.zip//acme-zip.zip");
    assert_eq!(file.to_string(), "/media/a/b.zip//acme-zip.zip:/x.txt");
    assert_eq!(file.parent(), Some(root.clone()));
    assert!(root.is_root());
    assert_eq!(root.parent(), None);
}

#[test]
fn parse_nested_mounts_from_the_text_form_and_print_them_back() {
    let text = "/media/a.zip//acme-zip.zip:/inner/b.tar//acme-tar.tar:/x/y";
    let nested = path(text);
    assert_eq!(nested.to_string(), text);
    assert_eq!(nested.mount_depth(), 2);
    assert_eq!(nested.root_id(), &media());
    let chain: Vec<_> = mount_chain(&nested)
        .into_iter()
        .map(|mount| (mount.source.to_string(), mount.provider_id.to_string()))
        .collect();
    let expected = [
        ("/media/a.zip", "acme-zip.zip"),
        ("/media/a.zip//acme-zip.zip:/inner/b.tar", "acme-tar.tar"),
    ];
    assert_eq!(
        chain,
        expected.map(|(source, provider)| (source.to_owned(), provider.to_owned()))
    );
}

#[test]
fn tell_paths_in_different_trees_apart_even_with_equal_segments() {
    let in_zip = path("/media/a.zip//acme-zip.zip:/x");
    assert_ne!(in_zip, path("/media/x"));
    assert!(path("/media/a.zip//acme-zip.zip:/").contains(&in_zip));
    assert!(!path("/media").contains(&in_zip));
}

#[test]
fn reject_malformed_mounted_paths() {
    for text in [
        "/media//acme-zip.zip:/x",
        "/media/a.zip//acme-zip.zip/x",
        "/media/a.zip//zip:/x",
        "/media/a.zip//Acme.zip:/x",
        "/media/a.zip//acme-zip.zip:x",
        "/media/a//b",
        "/BAD/a.zip//acme-zip.zip:/",
        "media:/a.zip//acme-zip.zip:/",
    ] {
        assert!(VfsPath::parse_text(text).is_err(), "{text}");
    }
}

#[test]
fn limit_nesting_depth() {
    let deepest = (0..MAX_MOUNT_DEPTH).fold(path("/media/a.zip"), |archive, _| {
        let root = open_zip(archive).expect("an archive can be opened");
        root.child(&name("a.zip"))
    });
    assert_eq!(deepest.mount_depth(), MAX_MOUNT_DEPTH);
    assert_eq!(open_zip(deepest.clone()), None);
    let deeper = format!("{deepest}//acme-zip.zip:/");
    assert!(VfsPath::parse_text(&deeper).is_err());
    // A root is no archive.
    assert_eq!(open_zip(path("/media")), None);
}

#[test]
fn list_the_lineage_through_source_files_up_to_the_configured_root() {
    let inside = path("/media/d/a.zip//acme-zip.zip:/x/y");
    let lineage: Vec<_> = path_lineage(&inside).collect();
    assert_eq!(
        texts(&lineage),
        [
            "/media/d/a.zip//acme-zip.zip:/x/y",
            "/media/d/a.zip//acme-zip.zip:/x",
            "/media/d/a.zip//acme-zip.zip:/",
            "/media/d/a.zip",
            "/media/d",
            "/media",
        ]
    );
}
