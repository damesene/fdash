//! Streams of bytes, in and out.

use crate::fdash::plugin::bytes;
use crate::fdash::plugin::types::PluginError;

/// What one read asks for.
const PIECE: u32 = 1 << 20;

/// An incoming stream. Dropped before its end, it is cancelled.
pub(crate) struct Incoming(Option<u32>);

impl Incoming {
    pub(crate) fn new(stream: u32) -> Self {
        Self(Some(stream))
    }

    /// The next bytes, never empty; None at the end.
    pub(crate) async fn next(&mut self) -> Result<Option<Vec<u8>>, PluginError> {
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
    pub(crate) async fn collect(mut self, length: u64) -> Result<Vec<u8>, PluginError> {
        let mut all = Vec::with_capacity(length.min(PIECE.into()) as usize);
        while let Some(piece) = self.next().await? {
            all.extend_from_slice(&piece);
        }
        Ok(all)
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
pub(crate) struct Outgoing(Option<u32>);

impl Outgoing {
    pub(crate) async fn open(call: u32) -> Result<Self, PluginError> {
        Ok(Self(Some(bytes::open(call).await?)))
    }

    pub(crate) fn id(&self) -> u32 {
        self.0.unwrap_or_default()
    }

    /// Waits while the reader is behind.
    pub(crate) async fn write(&self, piece: Vec<u8>) -> Result<(), PluginError> {
        if piece.is_empty() {
            return Ok(());
        }
        bytes::write(self.id(), piece).await
    }

    pub(crate) async fn finish(mut self) -> Result<(), PluginError> {
        bytes::finish(self.id()).await?;
        self.0 = None;
        Ok(())
    }
}

impl Drop for Outgoing {
    fn drop(&mut self) {
        if let Some(stream) = self.0 {
            bytes::abort(stream);
        }
    }
}
