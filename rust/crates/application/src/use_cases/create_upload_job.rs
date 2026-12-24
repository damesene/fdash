//! Counterpart of `packages/application/src/use-cases/create-upload-job.ts`.

use fdash_domain::{DomainError, Job, UploadRun, UserIdentity};

use super::not_ported::not_ported;

/// What creating an upload led to: the job, or the files whose names exist (policy `Ask`).
#[derive(Debug, Clone, PartialEq)]
pub enum CreateUploadOutcome {
    Started(Box<Job>),
    /// Indexes in `files` of the files whose names exist; nothing was created.
    Exists(Vec<usize>),
}

use_case! {
    /// Starts an upload as one job (owner decision 2026-12-21, ADR-0029): the files and folders of one
    /// user action into `target`. Before anything is written it checks access, the size limit and the
    /// names: a name the target root cannot store is `INVALID_NAME` (G45), a folder whose name a file
    /// takes is `ALREADY_EXISTS`; with policy `Ask` existing file names are answered as `Exists`, so
    /// the client asks the user before any byte moves (and starts again with `Overwrite` or `Rename`,
    /// or without those files). Then the folders are created and the job starts; its files come with
    /// `SendUploadFile`.
    CreateUploadJob
}

impl CreateUploadJob {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        run: UploadRun,
    ) -> Result<CreateUploadOutcome, DomainError> {
        not_ported("CreateUploadJob", (&self.deps, identity, run)).await
    }
}
