//! Names of fdash and of the format.

use fdash_zip_format::Segment;

use crate::fdash::plugin::types::{PathSegment, VfsPath};

pub(crate) fn to_segment(name: &PathSegment) -> Segment {
    match name {
        PathSegment::Text(text) => Segment::Text(text.as_str().into()),
        PathSegment::Bytes(text) => Segment::Bytes(text.as_str().into()),
    }
}

pub(crate) fn from_segment(name: &Segment) -> PathSegment {
    match name {
        Segment::Text(text) => PathSegment::Text((**text).to_owned()),
        Segment::Bytes(text) => PathSegment::Bytes((**text).to_owned()),
    }
}

pub(crate) fn child(folder: &VfsPath, name: PathSegment) -> VfsPath {
    let mut path = folder.clone();
    path.segments.push(name);
    path
}
