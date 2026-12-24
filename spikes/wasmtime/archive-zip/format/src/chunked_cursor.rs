//! A byte range of the archive, front to back in ranged chunks, so that a large central directory is never held whole.

use crate::bytes::{ReadAt, read_exact};
use crate::error::{Error, FormatError};

pub(crate) struct ChunkedCursor<'a, R> {
    read: &'a R,
    end: u64,
    chunk: u64,
    buffer: Vec<u8>,
    /// Of the next byte: in `buffer`, and in the archive.
    at: usize,
    position: u64,
}

impl<'a, R: ReadAt> ChunkedCursor<'a, R> {
    pub(crate) fn new(read: &'a R, start: u64, end: u64, chunk: u64) -> Self {
        Self {
            read,
            end,
            chunk,
            buffer: Vec::new(),
            at: 0,
            position: start,
        }
    }

    pub(crate) fn remaining(&self) -> u64 {
        self.end - self.position
    }

    pub(crate) async fn take(&mut self, length: u16) -> Result<&[u8], Error<R::Error>> {
        let length = u64::from(length);
        if length > self.remaining() {
            return Err(FormatError::new(
                "The zip archive is corrupt: a central directory record is cut short",
            )
            .into());
        }
        let kept = (self.buffer.len() - self.at) as u64;
        if length > kept {
            let buffer_end = self.position + kept;
            let want = (length - kept).max(self.chunk).min(self.end - buffer_end);
            let fresh = read_exact(self.read, buffer_end, want).await?;
            if kept == 0 {
                self.buffer = fresh;
            } else {
                self.buffer.drain(..self.at);
                self.buffer.extend_from_slice(&fresh);
            }
            self.at = 0;
        }
        let from = self.at;
        self.at += length as usize;
        self.position += length;
        Ok(self.buffer.get(from..self.at).unwrap_or_default())
    }
}
