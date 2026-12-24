//! Counterpart of the paths in `packages/adapters-node/src/plugins/runtime-mapping.ts`.

use fdash_contracts::plugin_runtime;
use fdash_core_api::wire::{from_path_dto, from_segment_dto};
use fdash_domain::{DomainError, EntryName, VfsPath};

pub(crate) fn from_runtime_path(path: plugin_runtime::VfsPath) -> Result<VfsPath, DomainError> {
    from_path_dto(&path.into())
}

pub(crate) fn from_runtime_segment(
    segment: plugin_runtime::PathSegment,
) -> Result<EntryName, DomainError> {
    from_segment_dto(&segment.into())
}

pub(crate) fn from_runtime_paths(
    paths: Vec<plugin_runtime::VfsPath>,
) -> Result<Vec<VfsPath>, DomainError> {
    paths.into_iter().map(from_runtime_path).collect()
}

#[cfg(test)]
mod tests {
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
    fn names_a_path_must_not_have_are_refused() {
        for name in ["..", ".", "", "a\0b"] {
            assert!(from_runtime_path(runtime("media", name)).is_err(), "{name}");
        }
        assert!(from_runtime_path(runtime("Not Root", "a")).is_err());
    }
}
