//! An entry of the central directory.

use crate::segment::Segment;

/// Where an entry's data is and how it is stored: what reading it needs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Data {
    /// 0 stored, 8 deflate; anything else cannot be read.
    pub method: u16,
    pub encrypted: bool,
    pub crc32: u32,
    pub compressed_size: u64,
    pub uncompressed_size: u64,
    pub local_header_offset: u64,
}

/// One central directory record, decoded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Record {
    pub raw_name: Vec<u8>,
    pub segments: Vec<Segment>,
    /// Absolute, drive-relative, empty or containing `..`: skip it with a warning.
    pub is_unsafe: bool,
    pub is_directory: bool,
    /// A Unix symbolic link (its data is the link's target).
    pub is_symlink: bool,
    pub flags: u16,
    pub mtime_ms: i64,
    pub data: Data,
}
