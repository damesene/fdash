//! The central directory: which entries an archive has.

use crate::bytes::{ReadAt, u16_at, u32_at};
use crate::chunked_cursor::ChunkedCursor;
use crate::dos_time::dos_to_ms;
use crate::end_records::{CENTRAL_HEADER_SIZE, locate_central_directory};
use crate::entry::{Data, Record};
use crate::error::{Error, FormatError};
use crate::extra_fields::{Zip64Candidates, apply_zip64, timestamp_mtime_ms, unicode_path};
use crate::names::decode_entry_name;

const CENTRAL_SIGNATURE: u32 = 0x0201_4b50;
/// What a ranged read asks for at most.
pub const CHUNK: u64 = 1 << 20;
const HOST_UNIX: u16 = 3;
const HOST_DARWIN: u16 = 19;
const S_IFMT: u32 = 0o170_000;
const S_IFLNK: u32 = 0o120_000;
const S_IFDIR: u32 = 0o040_000;

/// Reads the central directory of an archive of `size` bytes: the tail of the archive, the ZIP64 end records when
/// present, then the records in chunks of `chunk` bytes, each given to `found`, whose error ends it. Never reads entry data.
pub async fn read_index<R: ReadAt>(
    read: &R,
    size: u64,
    chunk: u64,
    mut found: impl FnMut(Record) -> Result<(), FormatError>,
) -> Result<(), Error<R::Error>> {
    let location = locate_central_directory(read, size).await?;
    let end = location.offset + location.size;
    let mut cursor = ChunkedCursor::new(read, location.offset, end, chunk);
    let mut count = 0;
    while cursor.remaining() >= 4 {
        let whole = cursor.remaining() >= u64::from(CENTRAL_HEADER_SIZE);
        let header = if whole {
            cursor.take(CENTRAL_HEADER_SIZE).await?.to_vec()
        } else {
            Vec::new()
        };
        if !whole || u32_at(&header, 0) != CENTRAL_SIGNATURE {
            // Some writers leave padding after the records; accept it once the claimed count is reached.
            if count >= location.entry_count {
                break;
            }
            return Err(FormatError::new(
                "The zip archive is corrupt: bad central directory record",
            )
            .into());
        }
        found(read_record(&mut cursor, &header, size).await?)?;
        count += 1;
    }
    if count < location.entry_count {
        return Err(FormatError::new(
            "The zip archive is corrupt: the central directory has fewer entries than claimed",
        )
        .into());
    }
    Ok(())
}

async fn read_record<R: ReadAt>(
    cursor: &mut ChunkedCursor<'_, R>,
    header: &[u8],
    size: u64,
) -> Result<Record, Error<R::Error>> {
    let flags = u16_at(header, 8);
    let raw_name = cursor.take(u16_at(header, 28)).await?.to_vec();
    let extra = cursor.take(u16_at(header, 30)).await?.to_vec();
    cursor.take(u16_at(header, 32)).await?;

    let wide = apply_zip64(
        &extra,
        Zip64Candidates {
            uncompressed_size: u32_at(header, 24).into(),
            compressed_size: u32_at(header, 20).into(),
            local_header_offset: u32_at(header, 42).into(),
        },
    )?;
    if wide.local_header_offset + wide.compressed_size > size {
        return Err(FormatError::truncated().into());
    }
    let name = decode_entry_name(&raw_name, flags, unicode_path(&extra));
    let mode = match u16_at(header, 4) >> 8 {
        HOST_UNIX | HOST_DARWIN => (u32_at(header, 38) >> 16) & S_IFMT,
        _ => 0,
    };
    Ok(Record {
        segments: name.segments,
        is_unsafe: name.is_unsafe,
        is_directory: name.is_directory || mode == S_IFDIR,
        is_symlink: mode == S_IFLNK,
        flags,
        mtime_ms: timestamp_mtime_ms(&extra)
            .unwrap_or_else(|| dos_to_ms(u16_at(header, 12), u16_at(header, 14))),
        data: Data {
            method: u16_at(header, 10),
            encrypted: flags & 1 != 0,
            crc32: u32_at(header, 16),
            compressed_size: wide.compressed_size,
            uncompressed_size: wide.uncompressed_size,
            local_header_offset: wide.local_header_offset,
        },
        raw_name,
    })
}
