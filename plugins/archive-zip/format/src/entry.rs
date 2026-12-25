//! An entry of the central directory.

use std::borrow::Cow;

use crate::error::FormatError;
use crate::segment::Segment;

pub(crate) const METHOD_STORED: u16 = 0;
pub(crate) const METHOD_DEFLATE: u16 = 8;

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

impl Data {
    /// Fails, naming it, for a compression method that cannot be read.
    pub fn check_method(&self) -> Result<(), FormatError> {
        match self.method {
            METHOD_STORED | METHOD_DEFLATE => Ok(()),
            method => Err(FormatError(Cow::Owned(format!(
                "Compression method {method} is not supported"
            )))),
        }
    }
}

/// One central directory record, decoded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Record {
    pub raw_name: Vec<u8>,
    pub segments: Vec<Segment>,
    /// Absolute, drive-relative, empty, too long, too deep, or containing `..` or NUL: skip it with a warning.
    pub is_unsafe: bool,
    pub is_directory: bool,
    /// A Unix symbolic link (its data is the link's target).
    pub is_symlink: bool,
    pub flags: u16,
    pub mtime_ms: i64,
    pub data: Data,
}
