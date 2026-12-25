//! Streams of bytes, in and out.

use crate::bindings::host::fdash::plugin::bytes;
use crate::log::{self, LogLevel};
use crate::types::{ErrorCode, PluginError};

/// What one read asks for.
const PIECE: u32 = 1 << 20;
/// What one write sends at most. fdash holds up to 64 MB for all calls of a plugin that wait, and each stream may have
/// a write that does.
const WRITTEN: usize = 256 << 10;

/// An incoming stream. Dropped before its end, it is cancelled.
#[derive(Debug)]
pub struct Incoming(Option<u32>);

impl Incoming {
    /// The stream a message of the host names, such as the body of an HTTP answer.
    pub fn new(stream: u32) -> Self {
        Self(Some(stream))
    }

    /// The next bytes, never empty and at most 1 MiB; None at the end.
    pub async fn next(&mut self) -> Result<Option<Vec<u8>>, PluginError> {
        let Some(stream) = self.0 else {
            return Ok(None);
        };
        let piece = bytes::read(stream, PIECE).await?;
        if piece.is_empty() {
            self.0 = None;
            return Ok(None);
        }
        Ok(Some(piece))
    }

    /// Everything, for short ranges of about `length` bytes. The room is made at once: grown piece by piece, it would
    /// take up to three times as much, depending on how the link cuts the pieces.
    pub async fn collect(self, length: u64) -> Result<Vec<u8>, PluginError> {
        let mut all = Vec::with_capacity(length.min(PIECE.into()) as usize);
        self.append_to(&mut all).await?;
        Ok(all)
    }

    /// Everything, behind what `all` holds already.
    pub async fn append_to(mut self, all: &mut Vec<u8>) -> Result<(), PluginError> {
        while let Some(piece) = self.next().await? {
            all.extend_from_slice(&piece);
        }
        Ok(())
    }
}

impl Drop for Incoming {
    fn drop(&mut self) {
        if let Some(stream) = self.0 {
            bytes::cancel(stream);
        }
    }
}

/// An outgoing stream. Dropped before [`Outgoing::finish`] it fails for its reader, so fdash never takes a short file
/// for a whole one.
#[derive(Debug)]
pub struct Outgoing(Option<u32>);

impl Outgoing {
    /// A new stream for the call `call`.
    pub async fn open(call: u32) -> Result<Self, PluginError> {
        Ok(Self(Some(bytes::open(call).await?)))
    }

    /// Its number, by which an answer names it.
    pub fn id(&self) -> u32 {
        self.0.unwrap_or_default()
    }

    /// Waits while the reader is behind. A large piece goes in parts.
    pub async fn write(&self, piece: Vec<u8>) -> Result<(), PluginError> {
        if piece.is_empty() {
            return Ok(());
        }
        if piece.len() <= WRITTEN {
            return bytes::write(self.id(), piece).await;
        }
        for part in piece.chunks(WRITTEN) {
            bytes::write(self.id(), part.to_vec()).await?;
        }
        Ok(())
    }

    /// Ends it. Everything was written.
    pub async fn finish(mut self) -> Result<(), PluginError> {
        bytes::finish(self.id()).await?;
        self.0 = None;
        Ok(())
    }

    /// For an answer that names the stream before its bytes are there: `write` goes on after the answer, while other calls
    /// are answered. A failure of it ends the stream as failed for its reader and is logged. Gives the stream's number.
    pub fn write_later<F>(self, write: impl FnOnce(Self) -> F) -> u32
    where
        F: Future<Output = Result<(), PluginError>> + 'static,
    {
        let id = self.id();
        let writing = write(self);
        wit_bindgen::spawn_local(async move {
            let Err(error) = writing.await else { return };
            // Whoever cancelled the call knows.
            if error.code != ErrorCode::Cancelled {
                let message = format!("Stream {id} broke off: {}", error.message);
                log::write(LogLevel::Warn, &message, None);
            }
        });
        id
    }
}

impl Drop for Outgoing {
    fn drop(&mut self) {
        if let Some(stream) = self.0 {
            bytes::abort(stream);
        }
    }
}
