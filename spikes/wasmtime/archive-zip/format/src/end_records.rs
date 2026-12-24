//! The records at the end of an archive: where its central directory is.

use std::borrow::Cow;

use crate::bytes::{ReadAt, read_exact, u16_at, u32_at, u64_at};
use crate::error::{Error, FormatError};

const EOCD_SIGNATURE: u32 = 0x0605_4b50;
const ZIP64_LOCATOR_SIGNATURE: u32 = 0x0706_4b50;
const ZIP64_EOCD_SIGNATURE: u32 = 0x0606_4b50;
const EOCD_SIZE: u64 = 22;
const ZIP64_LOCATOR_SIZE: u64 = 20;
const ZIP64_EOCD_SIZE: u64 = 56;
/// The end of central directory record plus the longest possible comment.
const MAX_TAIL: u64 = EOCD_SIZE + u16::MAX as u64;
/// The smallest central directory record.
pub(crate) const CENTRAL_HEADER_SIZE: u16 = 46;

const NOT_A_ZIP: FormatError =
    FormatError::new("Not a zip archive: no end of central directory record");
const MULTI_DISK: FormatError = FormatError::new("Multi-disk zip archives are not supported");

/// Where the central directory is and how many records it claims.
pub(crate) struct Location {
    pub(crate) offset: u64,
    pub(crate) size: u64,
    pub(crate) entry_count: u64,
}

/// Finds the end of central directory record (one ranged read of the last 65,557 bytes at most), follows the ZIP64
/// locator when present and checks that the central directory fits the archive.
pub(crate) async fn locate_central_directory<R: ReadAt>(
    read: &R,
    size: u64,
) -> Result<Location, Error<R::Error>> {
    if size < EOCD_SIZE {
        return Err(NOT_A_ZIP.into());
    }
    let tail_length = size.min(MAX_TAIL);
    let tail_start = size - tail_length;
    let tail = read_exact(read, tail_start, tail_length).await?;
    let at = find_eocd(&tail).ok_or(NOT_A_ZIP)?;
    let eocd_offset = tail_start + at as u64;
    let mut on_disk = u64::from(u16_at(&tail, at + 8));
    let mut found = Location {
        offset: u32_at(&tail, at + 16).into(),
        size: u32_at(&tail, at + 12).into(),
        entry_count: u16_at(&tail, at + 10).into(),
    };
    let mut end = eocd_offset;

    if let Some(locator) = read_locator(read, &tail, at, eocd_offset).await? {
        if u32_at(&locator, 4) != 0 || u32_at(&locator, 16) > 1 {
            return Err(MULTI_DISK.into());
        }
        let record_offset = u64_at(&locator, 8)?;
        if record_offset + ZIP64_EOCD_SIZE > eocd_offset - ZIP64_LOCATOR_SIZE {
            return Err(FormatError::new(
                "The zip archive is corrupt: bad ZIP64 end of central directory locator",
            )
            .into());
        }
        let record = read_exact(read, record_offset, ZIP64_EOCD_SIZE).await?;
        if u32_at(&record, 0) != ZIP64_EOCD_SIGNATURE {
            return Err(FormatError::new(
                "The zip archive is corrupt: no ZIP64 end of central directory record",
            )
            .into());
        }
        if u32_at(&record, 16) != 0 || u32_at(&record, 20) != 0 {
            return Err(MULTI_DISK.into());
        }
        on_disk = u64_at(&record, 24)?;
        found.entry_count = u64_at(&record, 32)?;
        found.size = u64_at(&record, 40)?;
        found.offset = u64_at(&record, 48)?;
        end = record_offset;
    } else if u16_at(&tail, at + 4) != 0 || u16_at(&tail, at + 6) != 0 {
        return Err(MULTI_DISK.into());
    }
    if on_disk != found.entry_count {
        return Err(MULTI_DISK.into());
    }
    if found.offset + found.size > end {
        let max = u64::from(u32::MAX);
        let sentinel =
            found.offset == max || found.size == max || found.entry_count == u64::from(u16::MAX);
        return Err(if sentinel {
            FormatError::new(
                "The zip archive is corrupt: ZIP64 values without a ZIP64 end of central directory record",
            )
        } else {
            FormatError::truncated()
        }
        .into());
    }
    if found.entry_count * u64::from(CENTRAL_HEADER_SIZE) > found.size {
        return Err(FormatError(Cow::Owned(format!(
            "The zip archive is corrupt: the central directory cannot hold {} entries",
            found.entry_count
        )))
        .into());
    }
    Ok(found)
}

/// The ZIP64 end of central directory locator just before the end record, if there is one.
async fn read_locator<R: ReadAt>(
    read: &R,
    tail: &[u8],
    at: usize,
    eocd_offset: u64,
) -> Result<Option<Vec<u8>>, Error<R::Error>> {
    let locator = if let Some(from) = at.checked_sub(ZIP64_LOCATOR_SIZE as usize) {
        tail.get(from..at).unwrap_or_default().to_vec()
    } else if let Some(from) = eocd_offset.checked_sub(ZIP64_LOCATOR_SIZE) {
        read_exact(read, from, ZIP64_LOCATOR_SIZE).await?
    } else {
        return Ok(None);
    };
    Ok((u32_at(&locator, 0) == ZIP64_LOCATOR_SIGNATURE).then_some(locator))
}

/// The position of the end of central directory record: the last one whose comment ends exactly at the end of the
/// archive (so a record-like sequence inside the comment is not taken for it), else the last one whose comment fits
/// (some writers leave bytes after the record).
fn find_eocd(tail: &[u8]) -> Option<usize> {
    let mut fitting = None;
    for at in (0..=tail.len().checked_sub(EOCD_SIZE as usize)?).rev() {
        if u32_at(tail, at) != EOCD_SIGNATURE {
            continue;
        }
        let end = at + EOCD_SIZE as usize + usize::from(u16_at(tail, at + 20));
        if end == tail.len() {
            return Some(at);
        }
        if end < tail.len() && fitting.is_none() {
            fitting = Some(at);
        }
    }
    fitting
}
