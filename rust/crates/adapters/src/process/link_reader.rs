//! Counterpart of `packages/adapters-node/src/process/pipe-read-stream.ts`.

use std::io;

use bytes::{Bytes, BytesMut};
use fdash_os::process::PipeEnd;

/// Most bytes one read asks for while no stream is on its way: enough for messages.
const MESSAGE_READ_BYTES: usize = 64 * 1024;
/// And while one is: a named pipe of Windows can hand over a whole frame with its header. The socket pairs
/// of Linux hold about 200 KiB.
const STREAM_READ_BYTES: usize = 256 * 1024 + 12;
/// A part this long or longer is handed on without a copy and keeps the memory of its whole read: at most twice
/// its bytes. A shorter one is copied, or a stream of single bytes would keep a read for each.
const SHARED_PART_BYTES: usize = STREAM_READ_BYTES / 2;

/// Reads a link in the way that fits what is on it. Long parts of a stream are handed on without a copy, for which
/// a read needs memory of its own; messages are parsed at once, so they share a small buffer and an idle
/// link holds little memory.
#[derive(Debug)]
pub(super) struct LinkReader {
    buffer: Box<[u8]>,
    /// The memory of the last read of a stream, which the next one uses again when nobody kept a part of it.
    last: Option<Bytes>,
    /// The last chunk had bytes of a stream, so the next one probably has too.
    has_stream: std::cell::Cell<bool>,
}

impl Default for LinkReader {
    fn default() -> Self {
        Self {
            buffer: vec![0; MESSAGE_READ_BYTES].into(),
            last: None,
            has_stream: false.into(),
        }
    }
}

/// What one read found.
#[derive(Debug)]
pub(super) struct Chunk<'a> {
    bytes: ChunkBytes<'a>,
    has_stream: &'a std::cell::Cell<bool>,
}

#[derive(Debug)]
enum ChunkBytes<'a> {
    Shared(&'a [u8]),
    Own(Bytes),
}

impl LinkReader {
    /// Waits for bytes; `None` when the link has ended.
    pub(super) fn read(&mut self, pipe: &PipeEnd) -> Option<Chunk<'_>> {
        self.read_with(|buffer| pipe.read(buffer))
    }

    fn read_with(
        &mut self,
        read: impl FnOnce(&mut [u8]) -> io::Result<usize>,
    ) -> Option<Chunk<'_>> {
        let last = self.last.take();
        let bytes = if self.has_stream.replace(false) {
            let unused = last.and_then(|last| last.try_into_mut().ok());
            let mut memory = unused.unwrap_or_else(|| BytesMut::zeroed(STREAM_READ_BYTES));
            let count = read(&mut memory).ok().filter(|count| *count > 0)?;
            let memory = memory.freeze();
            let bytes = memory.slice(..count);
            self.last = Some(memory);
            ChunkBytes::Own(bytes)
        } else {
            let count = read(&mut self.buffer).ok().filter(|count| *count > 0)?;
            ChunkBytes::Shared(self.buffer.get(..count)?)
        };
        let has_stream = &self.has_stream;
        Some(Chunk { bytes, has_stream })
    }
}

impl Chunk<'_> {
    pub(super) fn bytes(&self) -> &[u8] {
        match &self.bytes {
            ChunkBytes::Shared(bytes) => bytes,
            ChunkBytes::Own(bytes) => bytes,
        }
    }

    /// Bytes of a stream, a part of this chunk, to be handed on.
    pub(super) fn keep(&self, bytes: &[u8]) -> Bytes {
        self.has_stream.set(true);
        match &self.bytes {
            ChunkBytes::Own(chunk) if bytes.len() >= SHARED_PART_BYTES => chunk.slice_ref(bytes),
            _ => Bytes::copy_from_slice(bytes),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The memory of a read whose first `kept` bytes somebody keeps, and that of the read after it.
    fn memory_of_two_reads(kept: usize) -> [*const u8; 2] {
        let mut reader = LinkReader::default();
        let first = reader.read_with(|_| Ok(1)).expect("a chunk");
        // A stream has begun, so the next read is one of a stream.
        first.keep(b"a");
        let chunk = reader
            .read_with(|buffer| Ok(buffer.len()))
            .expect("a chunk");
        let memory = chunk.bytes().as_ptr();
        let part = chunk.keep(&chunk.bytes()[..kept]);
        assert_eq!(part.len(), kept);
        drop(chunk);
        let next = reader.read_with(|_| Ok(1)).expect("a chunk");
        [memory, next.bytes().as_ptr()]
    }

    #[test]
    fn a_short_part_does_not_keep_the_memory_of_its_read() {
        let [first, second] = memory_of_two_reads(SHARED_PART_BYTES - 1);
        assert_eq!(first, second);
    }

    #[test]
    fn a_long_part_is_not_copied_and_keeps_its_memory() {
        let [first, second] = memory_of_two_reads(SHARED_PART_BYTES);
        assert_ne!(first, second);
    }

    #[test]
    fn a_read_that_fails_or_finds_nothing_ends_the_link() {
        let mut reader = LinkReader::default();
        assert!(reader.read_with(|_| Ok(0)).is_none());
        assert!(
            reader
                .read_with(|_| Err(io::ErrorKind::BrokenPipe.into()))
                .is_none()
        );
    }
}
