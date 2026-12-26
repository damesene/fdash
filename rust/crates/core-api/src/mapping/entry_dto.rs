//! Roots, entries and listings as the API answers them.

use fdash_contracts::{DirectoryListingDto, EntryDto, EntrySymlink, RootDto};
use fdash_domain::{DirectoryListing, Entry, Root, VfsPath};

use crate::wire::{capabilities_to_dto, entry_kind_to_dto, to_path_dto};

pub(crate) fn to_root_dto(root: &Root) -> RootDto {
    RootDto {
        path: to_path_dto(&root.path),
        label: root.label.clone(),
        volume_name: root.volume_name.clone(),
        capabilities: capabilities_to_dto(&root.capabilities),
    }
}

pub(crate) fn to_entry_dto(entry: &Entry) -> EntryDto {
    let name = entry.path.name().map(ToString::to_string);
    EntryDto {
        path: to_path_dto(&entry.path),
        // The root folder itself has no name.
        display_name: name.unwrap_or_default().into(),
        kind: entry_kind_to_dto(entry.kind),
        size: entry.size,
        mtime_ms: entry.mtime_ms,
        mode: entry.mode.map(u64::from),
        is_hidden: entry.is_hidden,
        symlink: entry.symlink.as_ref().map(|symlink| EntrySymlink {
            target: symlink.target.as_ref().map(to_path_dto),
        }),
        child_count: entry.child_count,
    }
}

pub(crate) fn to_listing_dto(path: &VfsPath, listing: &DirectoryListing) -> DirectoryListingDto {
    DirectoryListingDto {
        path: to_path_dto(path),
        entries: listing.entries.iter().map(to_entry_dto).collect(),
        complete: listing.cursor.is_none(),
        cursor: listing.cursor.as_deref().map(Into::into),
    }
}

#[cfg(test)]
mod tests {
    use fdash_contracts::{Contract as _, EntryDto, RootDto, Wire as _};
    use fdash_domain::{
        DirectoryListing, Entry, EntryKind, EntryName, MountSpec, ProviderId, Root,
        RootCapabilities, VfsPath,
    };

    use super::{to_entry_dto, to_listing_dto, to_root_dto};

    fn path(text: &str) -> VfsPath {
        VfsPath::parse_text(text).unwrap()
    }

    fn folder(path: VfsPath) -> Entry {
        Entry {
            path,
            kind: EntryKind::Directory,
            size: None,
            mtime_ms: 0,
            mode: None,
            is_hidden: false,
            symlink: None,
            child_count: None,
            identity: None,
            born: None,
            born_uncertain: false,
            links: None,
        }
    }

    #[test]
    fn maps_a_mounted_root_with_its_source_path_and_provider() {
        let provider_id = ProviderId::parse("acme-zip.zip").unwrap();
        let source = path("/media/a.zip");
        let root = Root {
            path: VfsPath::mount_root(MountSpec {
                source,
                provider_id,
            })
            .unwrap(),
            label: "a.zip".into(),
            volume_name: None,
            capabilities: RootCapabilities {
                writable: false,
                case_sensitive: true,
                supports_symlinks: false,
                supports_posix_permissions: false,
                name_rules: None,
            },
        };
        let dto = to_root_dto(&root);
        assert_eq!(
            dto.path.to_json_text(),
            r#"{"rootId":"media","mount":{"source":{"rootId":"media","segments":["a.zip"]},"providerId":"acme-zip.zip"},"segments":[]}"#
        );
        assert_eq!(RootDto::parse(dto.to_json()), Ok(dto));
    }

    #[test]
    fn tells_the_name_of_a_drives_volume_beside_its_label() {
        let mut root = Root {
            path: path("/d"),
            label: "D:".into(),
            volume_name: None,
            capabilities: RootCapabilities {
                writable: true,
                case_sensitive: false,
                supports_symlinks: false,
                supports_posix_permissions: false,
                name_rules: None,
            },
        };
        assert!(!to_root_dto(&root).to_json_text().contains("volumeName"));
        root.volume_name = Some("data".into());
        let text = to_root_dto(&root).to_json_text();
        assert!(
            text.contains(r#""label":"D:","volumeName":"data""#),
            "{text}"
        );
    }

    #[test]
    fn passes_the_child_count_of_a_folder_through_and_leaves_it_out_when_unknown() {
        let mut entry = folder(path("/media/Movies"));
        assert!(!to_entry_dto(&entry).to_json_text().contains("childCount"));
        entry.child_count = Some(4);
        let counted = to_entry_dto(&entry);
        assert_eq!(counted.child_count, Some(4));
        assert_eq!(EntryDto::parse(counted.to_json()), Ok(counted));
    }

    #[test]
    fn shows_a_name_that_is_not_unicode_and_none_for_the_root_folder() {
        let odd = EntryName::from_bytes(b"a\xff").unwrap();
        let media = path("/media");
        let shown = to_entry_dto(&folder(media.child(&odd))).display_name;
        assert_eq!(shown, "a\\xFF");
        assert_eq!(to_entry_dto(&folder(media)).display_name, "");
    }

    #[test]
    fn a_listing_is_complete_without_a_cursor() {
        let mut listing = DirectoryListing::default();
        assert!(to_listing_dto(&path("/media"), &listing).complete);
        listing.cursor = Some("next".to_owned());
        assert!(!to_listing_dto(&path("/media"), &listing).complete);
    }
}
