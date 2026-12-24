//! Counterpart of `packages/application/src/use-cases/drafts.ts`: clipboard drafts (brief 11.5). Copy or
//! Cut stores the selection as a draft job, so it survives reloads and other devices see it through
//! job events. A draft becomes the job of its first paste, with its id (owner decision 2026-12-21).
//! Clearing a draft is `DiscardJob`.

use fdash_domain::{ClipboardMode, ConflictPolicy, DomainError, JobId, UserIdentity, VfsPath};

use super::not_ported::not_ported;
use crate::JobView;

use_case! {
    /// Copy or Cut: a new draft holding the sources (duplicates dropped). Nothing is read from disk.
    CreateDraft
}

impl CreateDraft {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        mode: ClipboardMode,
        sources: Vec<VfsPath>,
    ) -> Result<JobView, DomainError> {
        not_ported("CreateDraft", (&self.deps, identity, mode, sources)).await
    }
}

use_case! {
    /// "Add to existing": appends sources to a draft, ignoring ones it already holds.
    AddToDraft
}

impl AddToDraft {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
        sources: Vec<VfsPath>,
    ) -> Result<JobView, DomainError> {
        not_ported("AddToDraft", (&self.deps, identity, id, sources)).await
    }
}

use_case! {
    /// `POST /jobs/drafts/:id/paste`: the draft's sources become a copy (copy draft) or move (cut
    /// draft) plan into `target_dir`, checked like a plan from `POST /plans/transfer` and run at once.
    /// The draft becomes the job itself, so a second paste of it is `INVALID_TRANSITION`. A paste that
    /// fails its checks leaves the draft as it was.
    PasteDraft
}

impl PasteDraft {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
        target_dir: &VfsPath,
        conflict_policy: ConflictPolicy,
    ) -> Result<JobView, DomainError> {
        let inputs = (&self.deps, identity, id, target_dir, conflict_policy);
        not_ported("PasteDraft", inputs).await
    }
}
