//! Pending plans in memory.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, Plan, PlanId, UserId};

use super::recording::lock;
use crate::ports::{Clock, PlanStore, StoredPlan};

const TTL_MS: i64 = 30 * 60_000;

/// Simple plan store for use case tests: owner isolation and expiry from the last access, no size
/// caps. The production store with caps and LRU eviction lives in the adapters.
#[derive(Debug)]
pub struct InMemoryPlanStore {
    clock: Arc<dyn Clock>,
    plans: Mutex<HashMap<PlanId, Held>>,
}

#[derive(Debug)]
struct Held {
    owner_id: UserId,
    stored: StoredPlan,
    /// `Clock::elapsed`.
    last_access: i64,
}

impl InMemoryPlanStore {
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        let plans = Mutex::default();
        Self { clock, plans }
    }
}

#[async_trait]
impl PlanStore for InMemoryPlanStore {
    async fn put(&self, plan: Arc<Plan>, owner_id: &UserId) -> StoredPlan {
        let expires_at = self.clock.now() + TTL_MS;
        let stored = StoredPlan { plan, expires_at };
        let held = Held {
            owner_id: owner_id.clone(),
            stored: stored.clone(),
            last_access: self.clock.elapsed(),
        };
        lock(&self.plans).insert(stored.plan.id.clone(), held);
        stored
    }

    async fn get(&self, id: &PlanId, owner_id: &UserId) -> Result<StoredPlan, DomainError> {
        let elapsed = self.clock.elapsed();
        let mut plans = lock(&self.plans);
        let held = plans
            .get_mut(id)
            .filter(|held| held.owner_id == *owner_id && elapsed - held.last_access <= TTL_MS)
            .ok_or_else(|| {
                let message = "The plan expired or does not exist";
                DomainError::new(DomainErrorCode::PlanExpired, message)
                    .with_details([("planId", id.as_str().into())])
            })?;
        held.last_access = elapsed;
        held.stored.expires_at = self.clock.now() + TTL_MS;
        Ok(held.stored.clone())
    }

    async fn holds(&self, id: &PlanId, owner_id: &UserId) -> bool {
        let elapsed = self.clock.elapsed();
        lock(&self.plans)
            .get(id)
            .is_some_and(|held| held.owner_id == *owner_id && elapsed - held.last_access <= TTL_MS)
    }

    async fn delete(&self, id: &PlanId, owner_id: &UserId) {
        lock(&self.plans).retain(|key, held| key != id || held.owner_id != *owner_id);
    }

    async fn sweep(&self) -> usize {
        let elapsed = self.clock.elapsed();
        let mut plans = lock(&self.plans);
        let before = plans.len();
        plans.retain(|_, held| elapsed - held.last_access <= TTL_MS);
        before - plans.len()
    }
}
