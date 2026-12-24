//! Counterpart of `packages/application/src/use-cases/send-upload-file.ts`.

use std::pin::pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use fdash_domain::{
    DomainError, DomainErrorCode, Job, JobId, JobStatus, UploadConflictPolicy, UserIdentity,
};
use futures_util::future::{self, Either};
use futures_util::{StreamExt as _, TryStreamExt as _};

use super::upload_file::size_mismatch;
use super::{UploadConflict, UploadFile, UploadRequest, UseCaseDeps};
use crate::ports::{
    AccessAction, ByteSource, CancelSignal, CancelSource, UploadFileOutcome, UploadFileTicket,
};

/// Receives file `index` of an upload job (ADR-0029): the coordinator says where it goes, the bytes are
/// streamed through [`UploadFile`] (a temporary name, renamed when complete, the size limit and the
/// access checks), and the job counts them. `request` is the HTTP request's signal: when the browser
/// goes away mid-file, the write stops, its temporary file is removed and the job fails
/// (`UPLOAD_INTERRUPTED`). Cancelling the job aborts the write the same way and ends it `cancelled`. A
/// file that was received already is answered again without writing (a repeated request).
///
/// Exactly the size the job announced for the file must arrive: a request whose `content_length` says
/// otherwise is refused before anything is written, and a stream that runs past it or ends short of it
/// is cut off (`VALIDATION_ERROR`, reason `sizeMismatch`); the job fails either way.
///
/// It must run to its end, or the job waits for the end of this file until it is taken for stalled: a
/// transport whose requests are dropped runs it in a task of its own and cancels `request` instead.
#[derive(Debug, Clone)]
pub struct SendUploadFile {
    deps: Arc<UseCaseDeps>,
    files: Arc<UploadFile>,
}

impl SendUploadFile {
    pub(super) fn new(deps: &Arc<UseCaseDeps>, files: &Arc<UploadFile>) -> Self {
        Self {
            deps: Arc::clone(deps),
            files: Arc::clone(files),
        }
    }

    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
        index: usize,
        data: ByteSource,
        request: CancelSignal,
        content_length: Option<u64>,
    ) -> Result<Job, DomainError> {
        let own = self.deps.own_job(identity, id, AccessAction::Control);
        let own = own.await?;
        let uploads = &self.deps.uploads;
        let stop = CancelSource::new();
        let ticket = uploads
            .begin_file(id, &identity.id, index, stop.clone())
            .await?;
        let UploadFileTicket::Write {
            dir,
            name,
            conflict_policy,
            size,
        } = ticket
        else {
            return Ok(own.job);
        };
        let received = Arc::new(AtomicU64::new(0));
        let written = if content_length.is_some_and(|length| length != size) {
            let message = "The request's length differs from the file's announced size";
            Err(size_mismatch(message, size))
        } else {
            let upload = UploadRequest {
                dir,
                name,
                data: self.counted(id, index, data, &received),
                conflict: match conflict_policy {
                    UploadConflictPolicy::Ask => UploadConflict::Fail,
                    UploadConflictPolicy::Overwrite => UploadConflict::Overwrite,
                    UploadConflictPolicy::Rename => UploadConflict::Rename,
                },
                signal: Some(stop.signal()),
                expected_bytes: Some(size),
            };
            let writing = self.files.execute(identity, upload);
            stopped_by(&request, &stop, writing).await
        };
        let bytes = received.load(Ordering::Relaxed);
        let outcome = match &written {
            Ok(_) => UploadFileOutcome::Written { bytes },
            Err(_) if request.is_cancelled() => UploadFileOutcome::ClientGone,
            Err(error) => UploadFileOutcome::Failed(error.clone()),
        };
        let ended = uploads.end_file(id, index, outcome).await?;
        if ended.status == JobStatus::Cancelled {
            let cancelled =
                DomainError::new(DomainErrorCode::Cancelled, "The upload was cancelled");
            return Err(cancelled.with_details([("jobId", id.as_str().into())]));
        }
        written.map(|_| ended)
    }

    /// `data`, whose bytes the job counts as they come.
    fn counted(
        &self,
        id: &JobId,
        index: usize,
        data: ByteSource,
        received: &Arc<AtomicU64>,
    ) -> ByteSource {
        let (uploads, id) = (Arc::clone(&self.deps.uploads), id.clone());
        let received = Arc::clone(received);
        let count = move |chunk: &bytes::Bytes| {
            let length = u64::try_from(chunk.len()).unwrap_or(u64::MAX);
            let before = received.fetch_add(length, Ordering::Relaxed);
            uploads.file_progress(&id, index, before.saturating_add(length));
        };
        data.inspect_ok(count).boxed()
    }
}

/// Runs `work` to its end; `stop` is cancelled as soon as `request` is.
async fn stopped_by<T>(
    request: &CancelSignal,
    stop: &CancelSource,
    work: impl Future<Output = T>,
) -> T {
    if request.is_cancelled() {
        stop.cancel();
    }
    let watch = async {
        request.cancelled().await;
        stop.cancel();
        future::pending::<std::convert::Infallible>().await
    };
    // The watch is asked first: bytes that came after the request ended are not written.
    match future::select(pin!(watch), pin!(work)).await {
        Either::Left((never, _)) => match never {},
        Either::Right((done, _)) => done,
    }
}
