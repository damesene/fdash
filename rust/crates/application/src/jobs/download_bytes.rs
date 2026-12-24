//! Counterpart of `FileSlot` and `#bytes` in `packages/application/src/jobs/download-jobs.ts`: the
//! way of a download's file from its worker to its browser.

use std::sync::Arc;

use bytes::Bytes;
use fdash_domain::{DomainError, DomainErrorCode, JobId};
use futures_util::{FutureExt as _, StreamExt as _, stream};
use tokio::sync::oneshot;

use super::coordination::Coordination;
use super::job_rules::job_error;
use crate::ports::{ByteSource, IncomingStream};

/// The job's side of the file.
pub(super) struct FileSender {
    stream: Option<oneshot::Sender<Box<dyn IncomingStream>>>,
    end: oneshot::Sender<DomainError>,
}

/// The browser's side of the file.
pub(super) struct FileReceiver {
    /// The file's stream; fails when the job ended before it came.
    stream: oneshot::Receiver<Box<dyn IncomingStream>>,
    /// The job's error once it ended (a cancel when it has none).
    end: oneshot::Receiver<DomainError>,
}

pub(super) fn file_slot() -> (FileSender, FileReceiver) {
    let (stream_sender, stream) = oneshot::channel();
    let (end_sender, end) = oneshot::channel();
    let sender = FileSender {
        stream: Some(stream_sender),
        end: end_sender,
    };
    (sender, FileReceiver { stream, end })
}

impl FileSender {
    /// Hands the stream over, or back when nobody reads it or there was one before.
    pub(super) fn offer(
        &mut self,
        stream: Box<dyn IncomingStream>,
    ) -> Option<Box<dyn IncomingStream>> {
        match self.stream.take() {
            Some(sender) => sender.send(stream).err(),
            None => Some(stream),
        }
    }

    /// The job ended with `error`: a stream that has not come never will.
    pub(super) fn end(self, error: DomainError) {
        // Nobody asks when the browser is gone.
        drop(self.end.send(error));
    }
}

pub(super) fn cancelled(id: &JobId) -> DomainError {
    let message = "The download was cancelled";
    job_error(DomainErrorCode::Cancelled, message, id, [])
}

/// Cancels a download when it is dropped, unless its file was read to the end.
struct Reading {
    jobs: Arc<Coordination>,
    id: JobId,
    is_over: bool,
}

impl Drop for Reading {
    fn drop(&mut self) {
        if self.is_over {
            return;
        }
        let (jobs, id) = (Arc::clone(&self.jobs), self.id.clone());
        let cancel = async move {
            // A job that ended meanwhile needs no cancel.
            drop(
                jobs.serial(|jobs| async move { jobs.cancel(&id).await })
                    .await,
            );
        };
        self.jobs.deps.tasks.spawn(cancel.boxed());
    }
}

struct Reader {
    file: FileReceiver,
    /// Once it has arrived.
    stream: Option<Box<dyn IncomingStream>>,
    reading: Reading,
}

impl Reader {
    async fn next(&mut self) -> Option<Result<Bytes, DomainError>> {
        if self.stream.is_none() {
            self.stream = (&mut self.file.stream).await.ok();
        }
        if let Some(stream) = &mut self.stream {
            match stream.next().await {
                Some(Ok(bytes)) => return Some(Ok(bytes)),
                None => {
                    self.reading.is_over = true;
                    return None;
                }
                // The worker aborted the stream: the job failed or was cancelled.
                Some(Err(_)) => {}
            }
        }
        let end = (&mut self.file.end).await;
        self.reading.is_over = true;
        Some(Err(end.unwrap_or_else(|_| cancelled(&self.reading.id))))
    }
}

/// The file's bytes once its stream arrives. Dropping them before the end (the browser went away)
/// cancels the job and drops the rest of the stream.
pub(super) fn download_bytes(jobs: Arc<Coordination>, id: JobId, file: FileReceiver) -> ByteSource {
    let reader = Reader {
        file,
        stream: None,
        reading: Reading {
            jobs,
            id,
            is_over: false,
        },
    };
    let next = |reader: Option<Reader>| async {
        let mut reader = reader?;
        let bytes = reader.next().await?;
        // Nothing follows an error.
        let rest = bytes.is_ok().then_some(reader);
        Some((bytes, rest))
    };
    stream::unfold(Some(reader), next).boxed()
}
