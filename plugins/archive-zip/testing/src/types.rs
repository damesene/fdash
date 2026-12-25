//! What the tests in JavaScript give and get, as JSON (`zip-parts.ts` names the same).

use fdash_plugin_parts::Bytes;
use fdash_zip_format as zip;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(tag = "tag", content = "val", rename_all = "lowercase")]
pub enum Segment {
    Text(String),
    Bytes(String),
}

#[derive(Serialize)]
#[serde(tag = "tag", content = "val", rename_all = "lowercase")]
pub enum Failure {
    /// A `ZipFormatError`.
    Format(String),
    /// A read of the archive failed.
    Source,
    Other(String),
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Data {
    pub method: u16,
    pub encrypted: bool,
    pub crc32: u32,
    pub compressed_size: u64,
    pub uncompressed_size: u64,
    pub local_header_offset: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipRecord {
    pub raw_name: Bytes,
    pub segments: Vec<Segment>,
    pub is_unsafe: bool,
    pub is_directory: bool,
    pub is_symlink: bool,
    pub flags: u16,
    pub mtime_ms: i64,
    pub data: Data,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub name: Segment,
    pub is_directory: bool,
    pub mtime_ms: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedName {
    pub segments: Vec<Segment>,
    pub is_directory: bool,
    pub is_unsafe: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidates {
    pub uncompressed_size: u64,
    pub compressed_size: u64,
    pub local_header_offset: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnicodePath {
    pub name_crc32: u32,
    pub name: Bytes,
}

pub fn from_zip(name: &zip::Segment) -> Segment {
    match name {
        zip::Segment::Text(text) => Segment::Text((**text).to_owned()),
        zip::Segment::Bytes(text) => Segment::Bytes((**text).to_owned()),
    }
}

pub fn to_zip(name: &Segment) -> zip::Segment {
    match name {
        Segment::Text(text) => zip::Segment::Text(text.as_str().into()),
        Segment::Bytes(text) => zip::Segment::Bytes(text.as_str().into()),
    }
}

pub fn path(names: &[Segment]) -> Vec<zip::Segment> {
    names.iter().map(to_zip).collect()
}

pub fn data(data: Data) -> zip::Data {
    zip::Data {
        method: data.method,
        encrypted: data.encrypted,
        crc32: data.crc32,
        compressed_size: data.compressed_size,
        uncompressed_size: data.uncompressed_size,
        local_header_offset: data.local_header_offset,
    }
}

pub fn from_record(record: zip::Record) -> ZipRecord {
    ZipRecord {
        raw_name: Bytes(record.raw_name),
        segments: record.segments.iter().map(from_zip).collect(),
        is_unsafe: record.is_unsafe,
        is_directory: record.is_directory,
        is_symlink: record.is_symlink,
        flags: record.flags,
        mtime_ms: record.mtime_ms,
        data: Data {
            method: record.data.method,
            encrypted: record.data.encrypted,
            crc32: record.data.crc32,
            compressed_size: record.data.compressed_size,
            uncompressed_size: record.data.uncompressed_size,
            local_header_offset: record.data.local_header_offset,
        },
    }
}

pub fn to_record(record: ZipRecord) -> zip::Record {
    zip::Record {
        segments: path(&record.segments),
        raw_name: record.raw_name.0,
        is_unsafe: record.is_unsafe,
        is_directory: record.is_directory,
        is_symlink: record.is_symlink,
        flags: record.flags,
        mtime_ms: record.mtime_ms,
        data: data(record.data),
    }
}

pub fn node(node: &zip::Node) -> Node {
    Node {
        name: from_zip(&node.name),
        is_directory: node.children().is_some(),
        mtime_ms: match node.kind {
            zip::NodeKind::File { mtime_ms, .. } => Some(mtime_ms),
            zip::NodeKind::Directory { mtime_ms, .. } => mtime_ms,
        },
    }
}
