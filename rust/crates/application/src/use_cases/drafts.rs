//! Counterpart of `packages/application/src/use-cases/drafts.ts`: clipboard drafts (brief 11.5). Copy or
//! Cut stores the selection as a draft job, so it survives reloads and other devices see it through
//! job events. A draft becomes the job of its first paste, with its id (owner decision 2026-12-21).
//! Clearing a draft is `DiscardJob`.

use std::collections::HashMap;
use std::sync::Arc;

use fdash_domain::{
    ClipboardMode, ConflictPolicy, DomainError, DomainErrorCode, Job, JobDraft, JobId, JobStatus,
    NewJob, Plan, PlanId, RootKey, TransferDraft, TransferKind, TransferPlanInput, UserIdentity,
    VfsPath, add_to_draft, build_transfer_plan, create_draft_job,
};
use futures_util::future::join_all;

use super::UseCaseDeps;
use super::plan_checks::checked_plan;
use crate::JobView;
use crate::mounts::RootResolver;
use crate::ports::AccessAction;

/// Rounds of `AddToDraft` that find roots another addition brought in meanwhile, before giving up.
const MAX_ADD_ROUNDS: usize = 3;

/// Read access to every source; a cut draft will also remove them, so it needs write access too.
async fn check_source_access(
    deps: &UseCaseDeps,
    identity: &UserIdentity,
    mode: ClipboardMode,
    sources: &[VfsPath],
) -> Result<(), DomainError> {
    let actions: &[AccessAction] = match mode {
        ClipboardMode::Copy => &[AccessAction::Read],
        ClipboardMode::Cut => &[AccessAction::Read, AccessAction::Write],
    };
    let checks = sources.iter().flat_map(|path| {
        let checks = actions.iter();
        checks.map(move |action| deps.check_path(identity, *action, path))
    });
    join_all(checks).await.into_iter().collect()
}

/// What a draft needs to know about the roots of its sources.
#[derive(Debug, Default)]
struct SourceRoots(HashMap<RootKey, SourceRoot>);

#[derive(Debug, Clone, Copy)]
struct SourceRoot {
    case_sensitive: bool,
    writable: bool,
}

impl SourceRoots {
    /// Resolves the roots of `sources` that are not known yet: their case sensitivity, so a draft
    /// lists `A` and `a` once on a case-insensitive root, and whether they are writable, so a cut is
    /// refused on a read-only root. An unknown root fails here, not at paste time. Nothing is read
    /// from disk.
    async fn resolve(
        &mut self,
        resolver: &RootResolver,
        sources: impl IntoIterator<Item = &VfsPath>,
    ) -> Result<(), DomainError> {
        for path in sources {
            if path.is_root() {
                let message = "A root cannot be copied or moved as an item";
                return Err(DomainError::new(DomainErrorCode::ValidationError, message)
                    .with_details([("path", path.to_string().into())]));
            }
            if self.knows(path) {
                continue;
            }
            let capabilities = resolver.root(path).await?.capabilities;
            let root = SourceRoot {
                case_sensitive: capabilities.case_sensitive,
                writable: capabilities.writable,
            };
            self.0.insert(path.root_key().clone(), root);
        }
        Ok(())
    }

    fn knows(&self, path: &VfsPath) -> bool {
        self.0.contains_key(path.root_key())
    }

    /// The case rule for the domain's dedupe; every root asked for is known.
    fn is_case_sensitive(&self, root: &RootKey) -> bool {
        self.0.get(root).is_none_or(|root| root.case_sensitive)
    }

    /// A cut removes its sources, so every one must be on a writable root (checked at Cut, not
    /// Paste).
    fn check_writable(&self, mode: ClipboardMode, sources: &[VfsPath]) -> Result<(), DomainError> {
        let is_read_only = |path: &&VfsPath| {
            let root = self.0.get(path.root_key());
            !root.is_some_and(|root| root.writable)
        };
        let read_only = sources.iter().find(is_read_only);
        match read_only.filter(|_| mode == ClipboardMode::Cut) {
            None => Ok(()),
            Some(path) => {
                let message = "Items on a read-only root cannot be cut; copy them instead";
                Err(DomainError::new(DomainErrorCode::RootReadOnly, message)
                    .with_details([("path", path.to_string().into())]))
            }
        }
    }
}

/// The caller's job waiting for Start, of any kind, with what it holds; `INVALID_TRANSITION` for a job
/// that does not wait (any more).
pub(super) async fn own_draft(
    deps: &UseCaseDeps,
    identity: &UserIdentity,
    id: &JobId,
) -> Result<(Job, Arc<JobDraft>), DomainError> {
    let job = deps.own_job(identity, id, AccessAction::Control).await?.job;
    let draft = job.draft.clone();
    let waiting = draft.filter(|_| job.status == JobStatus::Draft);
    let draft =
        waiting.ok_or_else(|| not_a_draft(&job, "The job is not waiting for Start (any more)"))?;
    Ok((job, draft))
}

/// The caller's clipboard draft; `INVALID_TRANSITION` for a job that is not (or no longer) one.
async fn own_clipboard_draft(
    deps: &UseCaseDeps,
    identity: &UserIdentity,
    id: &JobId,
) -> Result<(Job, TransferDraft), DomainError> {
    let job = deps.own_job(identity, id, AccessAction::Control).await?.job;
    let draft = match job.draft.as_deref() {
        Some(JobDraft::Transfer(draft)) if job.status == JobStatus::Draft => draft.clone(),
        _ => {
            let message = "The job is not a clipboard draft (any more)";
            return Err(not_a_draft(&job, message));
        }
    };
    Ok((job, draft))
}

fn not_a_draft(job: &Job, message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::InvalidTransition, message).with_details([
        ("jobId", job.id.as_str().into()),
        ("status", job.status.as_str().into()),
    ])
}

/// The job keeps the draft's id, and its plan takes the same id like submitted plans.
pub(super) fn plan_id_of(draft: &Job) -> Result<PlanId, DomainError> {
    PlanId::parse(draft.id.as_str())
}

/// The plan of a paste: a copy draft copies its sources into `target_dir`, a cut draft moves them.
pub(super) fn transfer_plan(
    job: &Job,
    draft: &TransferDraft,
    target_dir: &VfsPath,
    conflict_policy: ConflictPolicy,
) -> Result<Plan, DomainError> {
    build_transfer_plan(TransferPlanInput {
        id: plan_id_of(job)?,
        kind: match draft.mode {
            ClipboardMode::Copy => TransferKind::Copy,
            ClipboardMode::Cut => TransferKind::Move,
        },
        sources: &draft.sources,
        target_dir,
        conflict_policy,
    })
}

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
        let deps = &self.deps;
        check_source_access(deps, identity, mode, &sources).await?;
        let mut roots = SourceRoots::default();
        roots.resolve(&deps.resolver, &sources).await?;
        roots.check_writable(mode, &sources)?;
        let new = NewJob {
            id: JobId::parse(&deps.ids.next())?,
            owner_id: identity.id.clone(),
            now: deps.clock.now(),
        };
        let is_case_sensitive = |root: &RootKey| roots.is_case_sensitive(root);
        let draft = create_draft_job(new, mode, &sources, is_case_sensitive)?;
        Ok(deps.scheduler.create_draft(draft).await?.into())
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
        let deps = &self.deps;
        let (_, draft) = own_clipboard_draft(deps, identity, id).await?;
        check_source_access(deps, identity, draft.mode, &sources).await?;
        let mut roots = SourceRoots::default();
        let all = draft.sources.iter().chain(&sources);
        roots.resolve(&deps.resolver, all).await?;
        roots.check_writable(draft.mode, &sources)?;
        // The change runs on the draft as it is then, which another addition may have given sources on
        // roots resolved by nobody here. Resolving takes I/O, which must not run inside the
        // scheduler's order, so such a change gives up, the new roots are resolved and the change is
        // tried again.
        let mut round = 1;
        loop {
            let mut unknown = Vec::new();
            let mut change = |current: &Job| {
                if let Some(JobDraft::Transfer(held)) = current.draft.as_deref() {
                    let held = held.sources.iter();
                    unknown = held.filter(|path| !roots.knows(path)).cloned().collect();
                }
                if !unknown.is_empty() {
                    let message = "The clipboard changed meanwhile; add the items again";
                    return Err(DomainError::new(DomainErrorCode::Conflict, message));
                }
                add_to_draft(current, &sources, |root| roots.is_case_sensitive(root))
            };
            let updated = deps.scheduler.update_draft(id, &mut change).await;
            if updated.is_ok() || unknown.is_empty() || round == MAX_ADD_ROUNDS {
                return updated.map(JobView::from);
            }
            roots.resolve(&deps.resolver, &unknown).await?;
            round += 1;
        }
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
        let (job, draft) = own_clipboard_draft(&self.deps, identity, id).await?;
        let plan = transfer_plan(&job, &draft, target_dir, conflict_policy)?;
        let plan = checked_plan(&self.deps, identity, plan).await?;
        let pasted = self.deps.scheduler.consume_draft(&job, plan).await?;
        Ok(pasted.into())
    }
}
