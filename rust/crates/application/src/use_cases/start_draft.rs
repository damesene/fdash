//! Starts a job that waits for it: a clipboard draft or a plugin's plan template (ADR-0027).

use fdash_domain::{
    ConflictPolicy, DomainError, JobDraft, JobId, UserIdentity, VfsPath, materialize_template,
};

use super::drafts::{own_draft, plan_id_of, transfer_plan};
use super::plan_checks::checked_plan;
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
        let (job, draft) = own_draft(&self.deps, identity, id).await?;
        let plan = match &*draft {
            JobDraft::Transfer(draft) => {
                let policy = conflict_policy.unwrap_or(ConflictPolicy::Ask);
                transfer_plan(&job, draft, target_dir, policy)?
            }
            JobDraft::PlanTemplate(template) => {
                materialize_template(template, plan_id_of(&job)?, target_dir)
            }
        };
        let plan = checked_plan(&self.deps, identity, plan).await?;
        let started = self.deps.scheduler.consume_draft(&job, plan).await?;
        Ok(started.into())
    }
}
