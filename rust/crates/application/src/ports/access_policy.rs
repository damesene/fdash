//! Counterpart of `packages/application/src/ports/access-policy.ts`.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DomainError, JobId, PlanId, RootId, UserId, UserIdentity, VfsPath};

/// What a user wants to do (A3). Coarse on purpose: per-path rules, roles and sharing can refine
/// the resource later without new actions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccessAction {
    Read,
    Write,
    Control,
    Manage,
}

/// What the action is applied to. A path inside a mounted archive names its configured root
/// ([`VfsPath::root_id`]), so per-root rules cover archives too.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccessResource {
    Root(RootId),
    Path(VfsPath),
    Job {
        job_id: JobId,
        owner_id: UserId,
    },
    /// A pending plan (before it becomes a job); only its owner sees it.
    Plan {
        plan_id: PlanId,
        owner_id: UserId,
    },
    Plugin(String),
    /// A user's own data: personal settings, saved tab sets and the per-user data store.
    Settings(UserId),
    System,
}

/// Decides whether an identity may act on a resource (A3, ADR-0016). Every use case calls it before
/// touching files, jobs, plugins or settings; a test with a deny-all policy proves none skips it.
/// v1 allows everything; users with rights on roots plug in here.
///
/// Errors: `PERMISSION_DENIED` (the message may be shown to the user; it never names resources the
/// user cannot see).
#[async_trait]
pub trait AccessPolicy: fmt::Debug + Send + Sync {
    async fn check(
        &self,
        identity: &UserIdentity,
        action: AccessAction,
        resource: AccessResource,
    ) -> Result<(), DomainError>;
}
