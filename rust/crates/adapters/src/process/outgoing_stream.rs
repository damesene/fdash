//! Counterpart of `openStream` in `packages/adapters-node/src/process/stream-transport.ts`.

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{LinkClosed, OutgoingStream};
use fdash_contracts::{FRAME_ABORT, FRAME_END, MAX_FRAME_PAYLOAD, encode_frame_header};
use tokio::sync::{mpsc, oneshot};

/// What the thread that writes the byte pipe is asked for, in this order.
#[derive(Debug)]
pub(super) enum ByteCommand {
    Frame {
        header: [u8; 8],
        payload: Bytes,
        /// Hears that the frame was written; dropped when it cannot be.
        written: oneshot::Sender<()>,
    },
    /// Ends the pipe.
    Close,
}

#[derive(Debug)]
pub(super) struct Outgoing {
    id: u32,
    commands: mpsc::UnboundedSender<ByteCommand>,
    /// The last frame, not known to be written. A stream has at most two under way: the pipe gets the
    /// next one without a pause, and the memory stays bounded.
    under_way: Option<oneshot::Receiver<()>>,
    ended: bool,
}

impl Outgoing {
    pub(super) fn new(id: u32, commands: mpsc::UnboundedSender<ByteCommand>) -> Self {
        Self {
            id,
            commands,
            under_way: None,
            ended: false,
        }
    }

    /// Hands a frame over and answers the one before it, to be waited for.
    fn frame(
        &mut self,
        length: u64,
        payload: Bytes,
    ) -> Result<Option<oneshot::Receiver<()>>, LinkClosed> {
        let length = u32::try_from(length).map_err(|_| LinkClosed)?;
        let header = encode_frame_header(self.id, length).map_err(|_| LinkClosed)?;
        let (written, done) = oneshot::channel();
        self.commands
            .send(ByteCommand::Frame {
                header,
                payload,
                written,
            })
            .map_err(|_| LinkClosed)?;
        Ok(self.under_way.replace(done))
    }

    fn payload(&mut self, part: Bytes) -> Result<Option<oneshot::Receiver<()>>, LinkClosed> {
        self.frame(u64::try_from(part.len()).unwrap_or(u64::MAX), part)
    }

    fn last(&mut self) -> Result<[Option<oneshot::Receiver<()>>; 2], LinkClosed> {
        self.ended = true;
        let before = self.frame(FRAME_END, Bytes::new())?;
        Ok([before, self.under_way.take()])
    }
}

/// The parts of a write, each at most one frame long, so that streams interleave.
fn parts(mut chunk: Bytes) -> impl Iterator<Item = Bytes> {
    let most = usize::try_from(MAX_FRAME_PAYLOAD).unwrap_or(usize::MAX);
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
            let before = self.payload(part)?;
            written(before).await?;
        }
        Ok(())
    }

    fn write_blocking(&mut self, chunk: Bytes) -> Result<(), LinkClosed> {
        parts(chunk).try_for_each(|part| written_blocking(self.payload(part)?))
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
}

impl Drop for Outgoing {
    fn drop(&mut self) {
        if !self.ended {
            // On a closed link the stream has failed at the receiver anyway.
            let _closed = self.frame(FRAME_ABORT, Bytes::new());
        }
    }
}
