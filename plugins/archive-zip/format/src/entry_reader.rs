//! The uncompressed data of one entry, piece by piece.

use std::borrow::Cow;

use crc32fast::Hasher;

use crate::bytes::{ReadAt, read_exact, u16_at, u32_at};
use crate::compression::{Inflate, Inflated};
use crate::entry::Data;
use crate::error::{Error, FormatError};

const LOCAL_SIGNATURE: u32 = 0x0403_4b50;
const LOCAL_HEADER_SIZE: u64 = 30;
pub(crate) const METHOD_STORED: u16 = 0;
pub(crate) const METHOD_DEFLATE: u16 = 8;

/// A part of an entry's uncompressed data; both default to all.
#[derive(Debug, Clone, Copy, Default)]
pub struct Range {
    pub offset: Option<u64>,
    pub length: Option<u64>,
}

/// Ranged reads of the archive from `at` to `end`.
struct Input {
    at: u64,
    end: u64,
    inflate: Option<Inflate>,
}

/// What becomes of the bytes read.
enum Check {
    /// The whole entry: its size and CRC-32 are checked at the end.
    Whole { size: u64, crc: Hasher },
    /// A part, without that check.
    Part { skip: u64, left: u64 },
}

/// Reads an entry through ranged reads of `chunk` bytes. Nothing is read before the first [`EntryReader::next`], and
/// nothing after it is dropped. Fails for encrypted entries, unsupported methods and corrupt data.
pub struct EntryReader<R> {
    read: R,
    entry: Data,
    check: Check,
    chunk: u64,
    input: Option<Input>,
    ended: bool,
}

impl<R: ReadAt> EntryReader<R> {
    pub fn new(read: R, entry: Data, range: Range, chunk: u64) -> Self {
        let size = entry.uncompressed_size;
        let start = range.offset.unwrap_or(0);
        let rest = size.saturating_sub(start);
        let length = range.length.map_or(rest, |length| length.min(rest));
        let check = if start > 0 || length < size {
            Check::Part {
                skip: start,
                left: length,
            }
        } else {
            Check::Whole {
                size: 0,
                crc: Hasher::new(),
            }
        };
        Self {
            read,
            entry,
            check,
            chunk,
            input: None,
            ended: false,
        }
    }

    /// The next bytes, never empty; None at the end.
    pub async fn next(&mut self) -> Result<Option<Vec<u8>>, Error<R::Error>> {
        while !self.ended {
            let Some(input) = &mut self.input else {
                self.input = self.start().await?;
                self.ended = self.input.is_none();
                continue;
            };
            let mut piece = match &mut input.inflate {
                None => next_chunk(&self.read, input, self.chunk).await?,
                Some(inflate) => match inflate.step()? {
                    Inflated::Data(data) => Some(data),
                    Inflated::Hungry => {
                        if let Some(more) = next_chunk(&self.read, input, self.chunk).await? {
                            if let Some(inflate) = &mut input.inflate {
                                inflate.put(more);
                            }
                            continue;
                        }
                        if let Some(inflate) = &input.inflate {
                            inflate.end()?;
                        }
                        None
                    }
                },
            };
            self.ended = self.checked(&mut piece)?;
            if piece.as_ref().is_some_and(|piece| !piece.is_empty()) {
                return Ok(piece);
            }
        }
        Ok(None)
    }

    /// Finds the entry's data; None when nothing of it is wanted.
    async fn start(&mut self) -> Result<Option<Input>, Error<R::Error>> {
        let entry = self.entry;
        if entry.encrypted {
            return Err(FormatError::new("Encrypted entries are not supported").into());
        }
        if entry.method != METHOD_STORED && entry.method != METHOD_DEFLATE {
            return Err(FormatError(Cow::Owned(format!(
                "Compression method {} is not supported",
                entry.method
            )))
            .into());
        }
        if matches!(self.check, Check::Part { left: 0, .. }) {
            return Ok(None);
        }
        let header = read_exact(&self.read, entry.local_header_offset, LOCAL_HEADER_SIZE).await?;
        if u32_at(&header, 0) != LOCAL_SIGNATURE {
            return Err(FormatError::new(
                "The zip archive is corrupt: an entry's local header is missing",
            )
            .into());
        }
        let names = u64::from(u16_at(&header, 26)) + u64::from(u16_at(&header, 28));
        let at = entry.local_header_offset + LOCAL_HEADER_SIZE + names;
        if entry.method == METHOD_DEFLATE {
            return Ok(Some(Input {
                at,
                end: at + entry.compressed_size,
                inflate: Some(Inflate::default()),
            }));
        }
        if entry.compressed_size != entry.uncompressed_size {
            return Err(FormatError::new("The entry is corrupt (stored sizes differ)").into());
        }
        // Of stored data only the wanted part is read.
        let (at, length) = match &mut self.check {
            Check::Whole { .. } => (at, entry.compressed_size),
            Check::Part { skip, left } => (at + std::mem::take(skip), *left),
        };
        Ok(Some(Input {
            at,
            end: at + length,
            inflate: None,
        }))
    }

    /// Checks or cuts a piece; true once nothing follows.
    fn checked(&mut self, piece: &mut Option<Vec<u8>>) -> Result<bool, FormatError> {
        const SIZE: FormatError = FormatError::new("The entry is corrupt (size mismatch)");
        match (&mut self.check, piece) {
            (Check::Whole { size, crc }, Some(piece)) => {
                *size += piece.len() as u64;
                if *size > self.entry.uncompressed_size {
                    return Err(SIZE);
                }
                crc.update(piece);
                Ok(false)
            }
            (Check::Whole { size, .. }, None) if *size != self.entry.uncompressed_size => Err(SIZE),
            (Check::Whole { crc, .. }, None) if crc.clone().finalize() != self.entry.crc32 => {
                Err(FormatError::new("The entry is corrupt (CRC mismatch)"))
            }
            (Check::Part { skip, left }, Some(piece)) => {
                let length = piece.len() as u64;
                let from = length.min(*skip);
                *skip -= from;
                piece.drain(..usize::try_from(from).unwrap_or(usize::MAX));
                piece.truncate(usize::try_from(*left).unwrap_or(usize::MAX));
                *left -= piece.len() as u64;
                Ok(*left == 0)
            }
            (_, None) => Ok(true),
        }
    }
}

async fn next_chunk<R: ReadAt>(
    read: &R,
    input: &mut Input,
    chunk: u64,
) -> Result<Option<Vec<u8>>, Error<R::Error>> {
    if input.at >= input.end {
        return Ok(None);
    }
    let length = chunk.min(input.end - input.at);
    let bytes = read_exact(read, input.at, length).await?;
    input.at += length;
    Ok(Some(bytes))
}
