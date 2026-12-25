//! The records an archive is written with.

use crate::bytes::Put as _;
use crate::dos_time::ms_to_dos;
use crate::extra_fields::{EXTRA_TIMESTAMP, EXTRA_ZIP64};

const VERSION: u16 = 20;
const VERSION_ZIP64: u16 = 45;
const MADE_BY_UNIX: u16 = 3 << 8;
/// Mode 0100644.
const FILE_ATTRIBUTES: u32 = 0o100_644 << 16;
/// Mode 040755 and the DOS flag of a directory.
const DIRECTORY_ATTRIBUTES: u32 = 0o040_755 << 16 | 0x10;
const MAX_U32: u64 = u32::MAX as u64;

/// What both headers of an entry say.
#[derive(Debug, Clone)]
pub(crate) struct Fields {
    /// At most 65,535 bytes.
    pub(crate) name: Vec<u8>,
    pub(crate) flags: u16,
    pub(crate) method: u16,
    pub(crate) mtime_ms: i64,
    /// The local header carries a ZIP64 extra field.
    pub(crate) zip64: bool,
}

/// What is known once the entry is written.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Written {
    pub(crate) crc32: u32,
    pub(crate) compressed_size: u64,
    pub(crate) uncompressed_size: u64,
    pub(crate) offset: u64,
}

fn low16(length: usize) -> u16 {
    u16::try_from(length).unwrap_or(u16::MAX)
}

/// The value, or the mark that it stands in a ZIP64 field.
fn narrow(value: u64, force: bool) -> u32 {
    u32::try_from(value)
        .ok()
        .filter(|_| !force)
        .unwrap_or(u32::MAX)
}

fn timestamp_extra(mtime_ms: i64) -> Vec<u8> {
    let seconds = mtime_ms
        .div_euclid(1000)
        .clamp(i32::MIN.into(), i32::MAX.into());
    let mut extra = Vec::with_capacity(9);
    extra.put16(EXTRA_TIMESTAMP).put16(5).put(&[1]);
    extra.put32(i32::try_from(seconds).unwrap_or_default().cast_unsigned());
    extra
}

fn put_times(record: &mut Vec<u8>, mtime_ms: i64) {
    let dos = ms_to_dos(mtime_ms);
    record.put16(dos.time).put16(dos.date);
}

/// A local file header whose CRC and sizes follow in a data descriptor (or are zero).
pub(crate) fn local_header(fields: &Fields) -> Vec<u8> {
    let mut extra = Vec::with_capacity(29);
    if fields.zip64 {
        extra.put16(EXTRA_ZIP64).put16(16).put64(0).put64(0);
    }
    extra.put(&timestamp_extra(fields.mtime_ms));
    let sizes = if fields.zip64 { u32::MAX } else { 0 };
    let version = if fields.zip64 { VERSION_ZIP64 } else { VERSION };
    let mut record = Vec::with_capacity(30 + fields.name.len() + extra.len());
    record.put32(0x0403_4b50).put16(version);
    record.put16(fields.flags).put16(fields.method);
    put_times(&mut record, fields.mtime_ms);
    record.put32(0).put32(sizes).put32(sizes);
    record
        .put16(low16(fields.name.len()))
        .put16(low16(extra.len()));
    record.put(&fields.name).put(&extra);
    record
}

/// The data descriptor after an entry's data; 8-byte sizes for ZIP64 entries.
pub(crate) fn data_descriptor(written: Written, zip64: bool) -> Vec<u8> {
    let mut record = Vec::with_capacity(24);
    record.put32(0x0807_4b50).put32(written.crc32);
    if zip64 {
        record.put64(written.compressed_size);
        record.put64(written.uncompressed_size);
    } else {
        record.put32(narrow(written.compressed_size, false));
        record.put32(narrow(written.uncompressed_size, false));
    }
    record
}

/// Appends a central directory record; `force_zip64` writes the ZIP64 extra field for every value.
pub(crate) fn put_central_record(
    record: &mut Vec<u8>,
    fields: &Fields,
    written: Written,
    is_directory: bool,
    force_zip64: bool,
) {
    let mut wide = Vec::with_capacity(24);
    for value in [
        written.uncompressed_size,
        written.compressed_size,
        written.offset,
    ] {
        if force_zip64 || value >= MAX_U32 {
            wide.put64(value);
        }
    }
    let mut extra = Vec::with_capacity(37);
    if !wide.is_empty() {
        extra.put16(EXTRA_ZIP64).put16(low16(wide.len())).put(&wide);
    }
    extra.put(&timestamp_extra(fields.mtime_ms));
    let version = if fields.zip64 || !wide.is_empty() {
        VERSION_ZIP64
    } else {
        VERSION
    };
    record.put32(0x0201_4b50);
    record.put16(MADE_BY_UNIX | version).put16(version);
    record.put16(fields.flags).put16(fields.method);
    put_times(record, fields.mtime_ms);
    record.put32(written.crc32);
    record.put32(narrow(written.compressed_size, force_zip64));
    record.put32(narrow(written.uncompressed_size, force_zip64));
    record
        .put16(low16(fields.name.len()))
        .put16(low16(extra.len()));
    record.put16(0).put16(0).put16(0);
    record.put32(if is_directory {
        DIRECTORY_ATTRIBUTES
    } else {
        FILE_ATTRIBUTES
    });
    record.put32(narrow(written.offset, force_zip64));
    record.put(&fields.name).put(&extra);
}

/// Where the written central directory is.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Summary {
    pub(crate) entry_count: u64,
    pub(crate) offset: u64,
    pub(crate) size: u64,
}

/// The records that end an archive, for a central directory that ends right before them.
pub(crate) fn end_records(summary: Summary, force_zip64: bool) -> Vec<u8> {
    let mut record = Vec::with_capacity(56 + 20 + 22);
    let count = u16::try_from(summary.entry_count)
        .ok()
        .filter(|_| !force_zip64)
        .unwrap_or(u16::MAX);
    if count == u16::MAX || summary.offset >= MAX_U32 || summary.size >= MAX_U32 {
        record.put32(0x0606_4b50).put64(44);
        record
            .put16(MADE_BY_UNIX | VERSION_ZIP64)
            .put16(VERSION_ZIP64);
        record.put32(0).put32(0);
        record.put64(summary.entry_count).put64(summary.entry_count);
        record.put64(summary.size).put64(summary.offset);
        record.put32(0x0706_4b50).put32(0);
        record.put64(summary.offset + summary.size).put32(1);
    }
    record.put32(0x0605_4b50).put16(0).put16(0);
    record.put16(count).put16(count);
    record.put32(narrow(summary.size, force_zip64));
    record.put32(narrow(summary.offset, force_zip64)).put16(0);
    record
}
