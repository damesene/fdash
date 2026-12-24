//! Counterpart of the paths in `packages/adapters-node/src/plugins/runtime-mapping.ts`.

use fdash_contracts::plugin_runtime;
use fdash_core_api::wire::{from_path_dto, from_segment_dto, to_path_dto, to_segment_dto};
use fdash_domain::{DomainError, EntryName, VfsPath};

pub fn to_runtime_path(path: &VfsPath) -> plugin_runtime::VfsPath {
    to_path_dto(path).into()
}

pub fn from_runtime_path(path: plugin_runtime::VfsPath) -> Result<VfsPath, DomainError> {
    from_path_dto(&path.into())
}

pub fn to_runtime_segment(name: &EntryName) -> plugin_runtime::PathSegment {
    to_segment_dto(name).into()
}

pub fn from_runtime_segment(
    segment: plugin_runtime::PathSegment,
) -> Result<EntryName, DomainError> {
    from_segment_dto(&segment.into())
}

pub(super) fn from_runtime_segments(
    segments: Vec<plugin_runtime::PathSegment>,
) -> Result<Vec<EntryName>, DomainError> {
    segments.into_iter().map(from_runtime_segment).collect()
}

pub(super) fn from_runtime_paths(
    paths: Vec<plugin_runtime::VfsPath>,
) -> Result<Vec<VfsPath>, DomainError> {
    paths.into_iter().map(from_runtime_path).collect()
}

#[cfg(test)]
mod tests {
    use fdash_contracts::{Contract as _, Wire as _};
    use fdash_domain::{MountSpec, ProviderId};
    use fdash_json::Json;

    use super::*;

    fn runtime(root_id: &str, name: &str) -> plugin_runtime::VfsPath {
        plugin_runtime::VfsPath {
            root_id: root_id.into(),
            mounts: Vec::new(),
            segments: vec![plugin_runtime::PathSegment::Text(
                plugin_runtime::PathSegmentText { val: name.into() },
            )],
        }
    }

    #[test]
    fn paths_with_mounts_and_names_that_are_not_utf8_are_mapped_both_ways() {
        let odd = EntryName::from_bytes(b"a\xff").unwrap();
        let mount = |source| {
            let provider_id = ProviderId::parse("zip.zip").unwrap();
            VfsPath::mount_root(MountSpec {
                source,
                provider_id,
            })
            .unwrap()
        };
        let zip = mount(VfsPath::parse_text("/media/a.zip").unwrap());
        let path = mount(zip.child(&odd)).child(&odd);
        let runtime = to_runtime_path(&path).to_json_text();
        let expected = concat!(
            r#"{"rootId":"media","mounts":["#,
            r#"{"source":[{"tag":"text","val":"a.zip"}],"providerId":"zip.zip"},"#,
            r#"{"source":[{"tag":"bytes","val":"Yf8="}],"providerId":"zip.zip"}],"#,
            r#""segments":[{"tag":"bytes","val":"Yf8="}]}"#
        );
        assert_eq!(runtime, expected);
        let read = plugin_runtime::VfsPath::parse(Json::parse(&runtime).unwrap()).unwrap();
        assert_eq!(from_runtime_path(read).unwrap(), path);
    }

    #[test]
    fn names_a_path_must_not_have_are_refused() {
        for name in ["..", ".", "", "a\0b"] {
            assert!(from_runtime_path(runtime("media", name)).is_err(), "{name}");
        }
        assert!(from_runtime_path(runtime("Not Root", "a")).is_err());
    }
}
