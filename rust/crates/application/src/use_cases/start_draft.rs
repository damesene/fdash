//! Counterpart of `packages/application/src/use-cases/start-draft.ts`.

use fdash_domain::{ConflictPolicy, DomainError, JobId, UserIdentity, VfsPath};

use super::not_ported::not_ported;
use crate::JobView;

use_case! {
    /// Start on a job that waits for it (ADR-0027, `POST /jobs/drafts/:id/start`): one entry for every
    /// kind of draft. A clipboard draft is pasted into `target_dir` (with `conflict_policy`, `Ask` when
    /// absent). A plan template becomes its plugin's plan with the outputs below `target_dir`, checked
    /// like any plugin plan (write access there, the plugin's operations, inputs still there) and run
    /// at once without a preview, with the template's own conflict policy: the user chose the
    /// operation, Start says where. Every draft is used up by its first start: the job keeps its id.
    StartDraft
}

impl StartDraft {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
        target_dir: &VfsPath,
        conflict_policy: Option<ConflictPolicy>,
    ) -> Result<JobView, DomainError> {
        let inputs = (&self.deps, identity, id, target_dir, conflict_policy);
        not_ported("StartDraft", inputs).await
    }
}
