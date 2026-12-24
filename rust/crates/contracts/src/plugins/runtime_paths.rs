//! Counterpart of `packages/contracts/src/plugins/runtime-paths.ts`: the wire path nests its mounts,
//! the plugin runtime has them in a flat list (ADR-0023). Shape only, without loss both ways.

use fdash_json::WireText;

use crate::generated::plugin_runtime::{self, MountStep, VfsPath};
use crate::generated::{MountDto, PathSegmentBytes, PathSegmentDto, VfsPathDto};

impl From<PathSegmentDto> for plugin_runtime::PathSegment {
    fn from(segment: PathSegmentDto) -> Self {
        match segment {
            PathSegmentDto::Text(val) => Self::Text(plugin_runtime::PathSegmentText { val }),
            PathSegmentDto::Bytes(PathSegmentBytes { bytes }) => {
                Self::Bytes(plugin_runtime::PathSegmentBytes { val: bytes.into() })
            }
        }
    }
}

/// Bytes that are not Base64 stay what they are, for the core's own check to refuse.
impl From<plugin_runtime::PathSegment> for PathSegmentDto {
    fn from(segment: plugin_runtime::PathSegment) -> Self {
        match segment {
            plugin_runtime::PathSegment::Text(text) => Self::Text(text.val),
            plugin_runtime::PathSegment::Bytes(bytes) => Self::Bytes(PathSegmentBytes {
                bytes: bytes.val.to_string_lossy().into_owned(),
            }),
        }
    }
}

impl From<VfsPathDto> for VfsPath {
    fn from(path: VfsPathDto) -> Self {
        let mut mounts = Vec::new();
        let mut mount = path.mount;
        // From the innermost mount outwards.
        while let Some(step) = mount {
            let MountDto {
                source,
                provider_id,
            } = *step;
            mounts.push(MountStep {
                source: converted(source.segments),
                provider_id: provider_id.into(),
            });
            mount = source.mount;
        }
        mounts.reverse();
        Self {
            root_id: path.root_id.into(),
            mounts,
            segments: converted(path.segments),
        }
    }
}

impl From<VfsPath> for VfsPathDto {
    fn from(path: VfsPath) -> Self {
        let root_id = lossy(&path.root_id);
        let mount = path.mounts.into_iter().fold(None, |mount, step| {
            let source = Self {
                root_id: root_id.clone(),
                mount,
                segments: converted(step.source),
            };
            Some(Box::new(MountDto {
                source: Box::new(source),
                provider_id: lossy(&step.provider_id),
            }))
        });
        Self {
            mount,
            segments: converted(path.segments),
            root_id,
        }
    }
}

fn converted<A, B: From<A>>(items: Vec<A>) -> Vec<B> {
    items.into_iter().map(B::from).collect()
}

/// An id with a lone surrogate matches no id; the core's own check refuses it.
fn lossy(text: &WireText) -> String {
    text.to_string_lossy().into_owned()
}
