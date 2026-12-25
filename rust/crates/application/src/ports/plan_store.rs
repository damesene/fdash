//! Port: keeps pending plans between their preview and their start.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, Plan, PlanId, UserId};

/// A pending plan and when it expires (ms since the epoch), as of the last access.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredPlan {
    pub plan: Arc<Plan>,
    pub expires_at: i64,
}

/// Pending plans between building and submission. In memory by design: lost on restart.
///
/// Promises:
/// - A plan is visible only to its owner; for anyone else, and for unknown or expired ids, `get`
///   returns `PLAN_EXPIRED`.
/// - Expiry is measured from the last access (`put` or `get`), using the configured TTL.
/// - When the per-user count or the total size cap is exceeded, least recently used plans are
///   evicted. Pending plans hold no locks and block nothing.
#[async_trait]
pub trait PlanStore: fmt::Debug + Send + Sync {
    /// Stores a plan; returns when it expires unless accessed again (F-21, the DTO's `expiresAt`).
    async fn put(&self, plan: Arc<Plan>, owner_id: &UserId) -> StoredPlan;

    async fn get(&self, id: &PlanId, owner_id: &UserId) -> Result<StoredPlan, DomainError>;

    /// Whether `get` would return the plan. It is no access: the plan expires when it would have.
    async fn holds(&self, id: &PlanId, owner_id: &UserId) -> bool;

    /// Removes a plan; unknown ids are ignored.
    async fn delete(&self, id: &PlanId, owner_id: &UserId);

    /// Removes expired plans; returns how many were removed.
    async fn sweep(&self) -> usize;
}
