//! The extra fields of a central directory record.

use crate::bytes::{u16_at, u32_at, u64_at};
use crate::error::FormatError;
use crate::names::UnicodePath;

pub(crate) const EXTRA_ZIP64: u16 = 0x0001;
pub(crate) const EXTRA_TIMESTAMP: u16 = 0x5455;
const EXTRA_UNICODE_PATH: u16 = 0x7075;

/// The data of the first extra field with `id`; a truncated trailing field is ignored.
pub fn find_extra_field(extra: &[u8], id: u16) -> Option<&[u8]> {
    let mut rest = extra;
    while rest.len() >= 4 {
        let end = 4 + usize::from(u16_at(rest, 2));
        let field = rest.get(4..end)?;
        if u16_at(rest, 0) == id {
            return Some(field);
        }
        rest = rest.get(end..)?;
    }
    None
}

/// The values of a central directory record that a ZIP64 extra field may replace.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Zip64Candidates {
    pub uncompressed_size: u64,
    pub compressed_size: u64,
    pub local_header_offset: u64,
}

/// Applies the ZIP64 extended information extra field (APPNOTE 4.5.3): it holds 8-byte values only for the fields whose
/// 32-bit value is 0xFFFFFFFF, in the order uncompressed size, compressed size, local header offset.
pub fn apply_zip64(
    extra: &[u8],
    mut values: Zip64Candidates,
) -> Result<Zip64Candidates, FormatError> {
    let mut rest = find_extra_field(extra, EXTRA_ZIP64).unwrap_or_default();
    for value in [
        &mut values.uncompressed_size,
        &mut values.compressed_size,
        &mut values.local_header_offset,
    ] {
        if *value != u64::from(u32::MAX) {
            continue;
        }
        let Some((wide, after)) = rest.split_at_checked(8) else {
            return Err(FormatError::new(
                "The zip archive is corrupt: a ZIP64 extra field is missing",
            ));
        };
        *value = u64_at(wide, 0)?;
        rest = after;
    }
    Ok(values)
}

/// The modification time of the extended timestamp extra field, in milliseconds.
pub fn timestamp_mtime_ms(extra: &[u8]) -> Option<i64> {
    let field = find_extra_field(extra, EXTRA_TIMESTAMP)?;
    if field.len() < 5 || field.first()? & 1 == 0 {
        return None;
    }
    Some(i64::from(u32_at(field, 1).cast_signed()) * 1000)
}

/// The Info-ZIP Unicode Path extra field, version 1.
pub fn unicode_path(extra: &[u8]) -> Option<UnicodePath<'_>> {
    let field = find_extra_field(extra, EXTRA_UNICODE_PATH)?;
    let name = field.get(5..)?;
    (field.first() == Some(&1)).then(|| UnicodePath {
        name_crc32: u32_at(field, 1),
        name,
    })
}
