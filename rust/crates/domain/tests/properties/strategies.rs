//! Names and paths of any kind.

use fdash_domain::{EntryName, MountSpec, ProviderId, RootId, VfsPath};
use proptest::collection::vec;
use proptest::prelude::*;

/// Any name: Unicode, pieces that the text form encodes, and bytes that need not be UTF-8.
pub(crate) fn any_name() -> impl Strategy<Value = EntryName> {
    let unicode = any::<String>().prop_map(String::into_bytes);
    let pieces = prop::sample::select(vec![
        "/", ":", "%", "%2F", "//", "\u{1}", "\u{1f}", "\u{7f}", "a", "é", ".",
    ]);
    let encoded = vec(pieces, 1..=6).prop_map(|pieces| pieces.concat().into_bytes());
    let bytes = vec(1..=u8::MAX, 1..=12);
    prop_oneof![unicode, encoded, bytes]
        .prop_filter_map("no name", |bytes| EntryName::from_bytes(&bytes).ok())
}

pub(crate) fn names(most: usize) -> impl Strategy<Value = Vec<EntryName>> {
    vec(any_name(), 0..=most)
}

pub(crate) fn root_id() -> impl Strategy<Value = RootId> {
    "[a-z0-9][a-z0-9_-]{0,31}".prop_map(|id| RootId::parse(&id).expect("a valid id"))
}

pub(crate) fn media() -> VfsPath {
    VfsPath::root(RootId::parse("media").expect("a valid id"))
}

/// A path below up to `most_mounts` archives.
pub(crate) fn any_path(most_mounts: usize) -> impl Strategy<Value = VfsPath> {
    let provider = prop::sample::select(vec!["acme-zip.zip", "acme-tar.tar", "x.y"]);
    let mounts = vec((vec(any_name(), 1..=3), provider), 0..=most_mounts);
    (root_id(), mounts, names(4)).prop_map(|(root_id, mounts, inner)| {
        let open = |root: VfsPath, (archive, provider): (Vec<EntryName>, &str)| {
            let mount = MountSpec {
                source: root.with_segments(archive),
                provider_id: ProviderId::parse(provider).expect("a valid id"),
            };
            VfsPath::mount_root(mount).expect("an archive can be opened")
        };
        let root = mounts.into_iter().fold(VfsPath::root(root_id), open);
        root.with_segments(inner)
    })
}
