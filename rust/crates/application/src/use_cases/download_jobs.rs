//! Counterpart of `packages/application/src/use-cases/download-jobs.ts`.

use fdash_domain::{DomainError, Job, JobId, UserIdentity, VfsPath};

use super::not_ported::not_ported;
use crate::ports::DownloadFile;

/// What a download packs and which plugin operation packs it (ADR-0033).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DownloadRequest {
    pub sources: Vec<VfsPath>,
    pub plugin_id: String,
    pub operation_id: String,
}

use_case! {
    /// Creates a download of folders or several items as one file (ADR-0033): the user may read every
    /// item, each exists, and the chosen plugin is enabled and declares the download role for the
    /// operation. The job waits for its browser to fetch it (`OpenDownload`).
    CreateDownloadJob
}

impl CreateDownloadJob {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        request: DownloadRequest,
    ) -> Result<Job, DomainError> {
        not_ported("CreateDownloadJob", (&self.deps, identity, request)).await
    }
}

use_case! {
    /// The browser fetches its download (ADR-0033): the job must be the user's and controllable by
    /// them, since fetching starts it. Answers the file whose bytes the response streams.
    OpenDownload
}

impl OpenDownload {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
    ) -> Result<DownloadFile, DomainError> {
        not_ported("OpenDownload", (&self.deps, identity, id)).await
    }
}
