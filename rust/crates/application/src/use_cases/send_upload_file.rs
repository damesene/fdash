//! Counterpart of `packages/application/src/use-cases/send-upload-file.ts`.

use std::sync::Arc;

use fdash_domain::{DomainError, Job, JobId, UserIdentity};

use super::not_ported::not_ported;
use super::{UploadFile, UseCaseDeps};
use crate::ports::{ByteSource, CancelSignal};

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
        let input = (identity, id, index, data, request, content_length);
        not_ported("SendUploadFile", (&self.deps, &self.files, input)).await
    }
}
