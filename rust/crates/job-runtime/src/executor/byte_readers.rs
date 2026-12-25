//! Readers that count bytes and stop while they pass, and the checksum of a file.

use std::fmt;

use fdash_application::ports::{ByteReader, CancelSignal};
use fdash_domain::DomainError;
use sha2::{Digest as _, Sha256};

use super::execution_state::cancelled;

pub(super) type Checksum = [u8; 32];

/// How much of a file is read at once for its checksum.
const CHECKSUM_BUFFER: usize = 256 * 1024;

/// Passes a reader through, telling the bytes of every chunk and stopping at the next one once
/// cancelled (brief 7.4: copy loops check the signal at every chunk).
pub(super) struct Counted<'r, F> {
    data: &'r mut dyn ByteReader,
    signal: &'r CancelSignal,
    on_bytes: F,
}

impl<'r, F: FnMut(u64) + Send> Counted<'r, F> {
    pub(super) fn new(data: &'r mut dyn ByteReader, signal: &'r CancelSignal, on_bytes: F) -> Self {
        Self {
            data,
            signal,
            on_bytes,
        }
    }
}

impl<F: FnMut(u64) + Send> ByteReader for Counted<'_, F> {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        let length = self.data.read(buffer)?;
        if length > 0 {
            if self.signal.is_cancelled() {
                return Err(cancelled());
            }
            (self.on_bytes)(u64::try_from(length).unwrap_or(u64::MAX));
        }
        Ok(length)
    }
}

impl<F> fmt::Debug for Counted<'_, F> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("Counted")
            .field("data", &self.data)
            .finish_non_exhaustive()
    }
}

/// SHA-256 of everything `data` has left. `signal` stops it at the next chunk.
pub(super) fn sha256(
    data: &mut dyn ByteReader,
    signal: Option<&CancelSignal>,
) -> Result<Checksum, DomainError> {
    let mut hash = Sha256::new();
    let mut buffer = vec![0; CHECKSUM_BUFFER];
    loop {
        let length = data.read(&mut buffer)?;
        let (read, _) = buffer.split_at(length.min(CHECKSUM_BUFFER));
        if read.is_empty() {
            return Ok(hash.finalize().into());
        }
        if signal.is_some_and(CancelSignal::is_cancelled) {
            return Err(cancelled());
        }
        hash.update(read);
    }
}
