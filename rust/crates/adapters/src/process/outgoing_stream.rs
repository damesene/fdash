//! A byte stream that this side sends on a link.

use std::sync::Arc;

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{LinkClosed, OutgoingStream};
use fdash_contracts::{LinkFrameKind, MAX_LINK_DATA_BYTES};
use tokio::sync::oneshot;

use super::link_writer::{LinkWriter, StreamFrame};
use super::stream_window::OpenWindow;

#[derive(Debug)]
pub(super) struct Outgoing {
    id: u32,
    writer: Arc<LinkWriter>,
    window: OpenWindow,
    /// The last frame, not known to be written. A stream has at most two under way: the link gets the
    /// next one without a pause, and the streams take turns.
    under_way: Option<oneshot::Receiver<()>>,
    ended: bool,
    /// Told with the frame that aborts it.
    reason: u8,
}

impl Outgoing {
    pub(super) fn new(id: u32, writer: Arc<LinkWriter>, window: OpenWindow) -> Self {
        Self {
            id,
            writer,
            window,
            under_way: None,
            ended: false,
            reason: 0,
        }
    }

    /// Hands a frame over and answers the one before it, to be waited for.
    fn frame(
        &mut self,
        kind: LinkFrameKind,
        payload: Bytes,
    ) -> Result<Option<oneshot::Receiver<()>>, LinkClosed> {
        let (written, done) = oneshot::channel();
        self.writer.frame(StreamFrame {
            kind,
            stream: self.id,
            payload,
            reason: self.reason,
            written,
        })?;
        Ok(self.under_way.replace(done))
    }

    fn last(&mut self) -> Result<[Option<oneshot::Receiver<()>>; 2], LinkClosed> {
        self.ended = true;
        let before = self.frame(LinkFrameKind::End, Bytes::new())?;
        Ok([before, self.under_way.take()])
    }
}

/// The parts of a write, each at most one frame long.
fn parts(mut chunk: Bytes) -> impl Iterator<Item = Bytes> {
    let most = usize::try_from(MAX_LINK_DATA_BYTES).unwrap_or(usize::MAX);
    std::iter::from_fn(move || {
        let part = chunk.split_to(chunk.len().min(most));
        (!part.is_empty()).then_some(part)
    })
}

async fn written(frame: Option<oneshot::Receiver<()>>) -> Result<(), LinkClosed> {
    match frame {
        Some(frame) => frame.await.map_err(|_| LinkClosed),
        None => Ok(()),
    }
}

fn written_blocking(frame: Option<oneshot::Receiver<()>>) -> Result<(), LinkClosed> {
    frame.map_or(Ok(()), |frame| {
        frame.blocking_recv().map_err(|_| LinkClosed)
    })
}

#[async_trait]
impl OutgoingStream for Outgoing {
    fn id(&self) -> u32 {
        self.id
    }

    async fn write(&mut self, chunk: Bytes) -> Result<(), LinkClosed> {
        for part in parts(chunk) {
            self.window.acquire(part.len()).await?;
            let before = self.frame(LinkFrameKind::Data, part)?;
            written(before).await?;
        }
        Ok(())
    }

    fn write_blocking(&mut self, chunk: Bytes) -> Result<(), LinkClosed> {
        parts(chunk).try_for_each(|part| {
            self.window.acquire_blocking(part.len())?;
            written_blocking(self.frame(LinkFrameKind::Data, part)?)
        })
    }

    async fn end(mut self: Box<Self>) -> Result<(), LinkClosed> {
        for frame in self.last()? {
            written(frame).await?;
        }
        Ok(())
    }

    fn end_blocking(mut self: Box<Self>) -> Result<(), LinkClosed> {
        self.last()?.into_iter().try_for_each(written_blocking)
    }

    fn fail(mut self: Box<Self>, reason: u8) {
        self.reason = reason;
    }
}

impl Drop for Outgoing {
    fn drop(&mut self) {
        if !self.ended {
            // On a closed link the stream has failed at the receiver anyway.
            let _closed = self.frame(LinkFrameKind::Abort, Bytes::new());
        }
    }
}
