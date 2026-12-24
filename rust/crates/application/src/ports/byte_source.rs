//! Counterpart of `ByteSource` in `packages/application/src/ports/vfs-provider.ts`.

use std::fmt;

use bytes::Bytes;
use fdash_domain::DomainError;
use futures_util::StreamExt as _;
use futures_util::stream::{self, BoxStream};

/// A stream of bytes. Consumers may stop early by dropping it; providers must release resources then.
/// After a failure (the file was replaced, shrank, or became unreadable) it has ended.
pub type ByteSource = BoxStream<'static, Result<Bytes, DomainError>>;

/// A source of these bytes, in one piece.
pub fn byte_source(bytes: impl Into<Bytes>) -> ByteSource {
    stream::iter([Ok(bytes.into())]).boxed()
}

/// A stream of bytes for blocking code: the job worker has no async runtime (ADR-0040, 1). The
/// caller owns the buffer, so a copy of a large file uses one.
pub trait ByteReader: fmt::Debug + Send {
    /// Fills the start of `buffer` and answers how many bytes; 0 only at the end (or for an empty
    /// buffer). May answer fewer than there is room for. After a failure it is not read again.
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError>;
}

/// Reads bytes held in memory.
#[derive(Debug, Clone)]
pub struct BytesReader(Bytes);

impl BytesReader {
    pub fn new(bytes: impl Into<Bytes>) -> Self {
        Self(bytes.into())
    }
}

impl ByteReader for BytesReader {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        let length = buffer.len().min(self.0.len());
        let (target, _) = buffer.split_at_mut(length);
        target.copy_from_slice(&self.0.split_to(length));
        Ok(length)
    }
}
