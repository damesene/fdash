//! Entries of a listing as the columns of a part (ADR-0057).

use fdash_contracts::{
    ListingItemPart, ListingItemPartChildCountsItem, ListingItemPartDisplayNamesItem,
    ListingItemPartTargetsItem, PathSegmentDto,
};
use fdash_domain::{Entry, EntryKind};

use crate::wire::{to_path_dto, to_segment_dto};

/// `None` for no entries: a part has some.
pub(crate) fn to_listing_part(entries: &[Entry]) -> Option<ListingItemPart> {
    let names: Vec<_> = entries
        .iter()
        .filter_map(|entry| entry.path.name())
        .collect();
    if names.is_empty() {
        return None;
    }
    let modes: Option<Vec<_>> = entries
        .iter()
        .map(|entry| entry.mode.map(u64::from))
        .collect();
    let names: Vec<_> = names.into_iter().map(to_segment_dto).collect();
    let display_names = names.iter().zip(entries).enumerate();
    let display_names =
        display_names.filter(|(_, (name, _))| matches!(name, PathSegmentDto::Bytes(_)));
    let display_names = display_names.filter_map(|(at, (_, entry))| {
        let name = entry.path.name()?.to_string().into();
        Some(ListingItemPartDisplayNamesItem {
            at: at as u64,
            name,
        })
    });
    let targets = numbered(entries).filter_map(|(at, entry)| {
        let path = to_path_dto(entry.symlink.as_ref()?.target.as_ref()?);
        Some(ListingItemPartTargetsItem { at, path })
    });
    let child_counts = numbered(entries).filter_map(|(at, entry)| {
        let count = entry.child_count?;
        Some(ListingItemPartChildCountsItem { at, count })
    });
    Some(ListingItemPart {
        kinds: entries.iter().map(|entry| letter(entry.kind)).collect(),
        sizes: entries.iter().map(|entry| entry.size).collect(),
        times: entries.iter().map(|entry| entry.mtime_ms).collect(),
        modes,
        hidden: some(numbered(entries).filter_map(|(at, entry)| entry.is_hidden.then_some(at))),
        display_names: some(display_names),
        targets: some(targets),
        child_counts: some(child_counts),
        names,
    })
}

const fn letter(kind: EntryKind) -> char {
    match kind {
        EntryKind::File => 'f',
        EntryKind::Directory => 'd',
        EntryKind::Symlink => 's',
        EntryKind::Other => 'o',
    }
}

fn numbered(entries: &[Entry]) -> impl Iterator<Item = (u64, &Entry)> {
    (0..).zip(entries)
}

/// A column that nobody has is left out.
fn some<T>(column: impl Iterator<Item = T>) -> Option<Vec<T>> {
    let column: Vec<_> = column.collect();
    (!column.is_empty()).then_some(column)
}

#[cfg(test)]
mod tests {
    use fdash_contracts::{Contract as _, ListingItem, PathSegmentDto, Wire as _};
    use fdash_domain::{Entry, EntryKind, EntryName, Symlink, VfsPath};

    use super::to_listing_part;

    fn entry(name: &EntryName, kind: EntryKind) -> Entry {
        Entry {
            is_hidden: name.is_hidden(),
            path: VfsPath::parse_text("/media/docs").unwrap().child(name),
            kind,
            size: (kind == EntryKind::File).then_some(5),
            mtime_ms: 1_700_000_000_000,
            mode: None,
            symlink: None,
            child_count: None,
            identity: None,
            born: None,
            born_uncertain: false,
            links: None,
        }
    }

    fn named(name: &str, kind: EntryKind) -> Entry {
        entry(&EntryName::parse(name).unwrap(), kind)
    }

    #[test]
    fn columns_that_nobody_has_are_left_out() {
        let entries = ["a.txt", "b:\"c\""].map(|name| named(name, EntryKind::File));
        let text = ListingItem::Part(to_listing_part(&entries).unwrap()).to_json_text();
        assert_eq!(
            text,
            r#"{"type":"part","names":["a.txt","b:\"c\""],"kinds":"ff","sizes":[5,5],"times":[1700000000000,1700000000000]}"#
        );
        assert!(to_listing_part(&[]).is_none());
    }

    #[test]
    fn what_only_some_have_names_its_entry() {
        let mut folder = named("sub", EntryKind::Directory);
        folder.child_count = Some(3);
        let mut link = named("link", EntryKind::Symlink);
        let target = VfsPath::parse_text("/media/docs/a.txt").unwrap();
        link.symlink = Some(Symlink {
            target: Some(target.clone()),
        });
        let mut broken = named("broken", EntryKind::Symlink);
        broken.symlink = Some(Symlink { target: None });
        let bytes = entry(&EntryName::from_bytes(b"f\xff").unwrap(), EntryKind::Other);
        let hidden = named(".hidden", EntryKind::File);
        let entries = [folder, link, broken, bytes, hidden];
        let part = to_listing_part(&entries).unwrap();

        assert_eq!(part.kinds, "dssof");
        assert_eq!(part.sizes, [None, None, None, None, Some(5)]);
        assert_eq!(part.hidden, Some(vec![4]));
        assert!(matches!(part.names.get(3), Some(PathSegmentDto::Bytes(_))));
        let displayed = part.display_names.as_deref().unwrap();
        assert_eq!(
            displayed.iter().map(|shown| shown.at).collect::<Vec<_>>(),
            [3]
        );
        let targets = part.targets.as_deref().unwrap();
        assert_eq!(
            targets.iter().map(|target| target.at).collect::<Vec<_>>(),
            [1]
        );
        let counts = part.child_counts.as_deref().unwrap();
        assert_eq!(
            counts
                .iter()
                .map(|of| (of.at, of.count))
                .collect::<Vec<_>>(),
            [(0, 3)]
        );

        let item = ListingItem::Part(part);
        let json = fdash_json::Json::parse(&item.to_json_text()).unwrap();
        assert_eq!(ListingItem::parse(json), Ok(item));
    }

    #[test]
    fn the_rights_are_there_when_every_entry_has_some() {
        let mut entries = ["a", "b"].map(|name| named(name, EntryKind::File));
        for entry in &mut entries {
            entry.mode = Some(0o644);
        }
        let modes = to_listing_part(&entries).unwrap().modes;
        assert_eq!(modes, Some(vec![0o644, 0o644]));
    }
}
