//! Pending plans in memory, limited in number and size.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use fdash_application::ports::{Clock, PlanStore, StoredPlan};
use fdash_domain::{
    DomainError, DomainErrorCode, EditPiece, EntryName, Operation, Plan, PlanId, UserId, VfsPath,
};
use fdash_json::WireText;

#[derive(Debug, Clone)]
pub struct MemoryPlanStoreOptions {
    pub clock: Arc<dyn Clock>,
    /// Expiry from the last access (`plans.ttlMinutes`).
    pub ttl_ms: i64,
    /// Pending plans per user (`plans.maxPerUser`); the least recently used is evicted beyond it.
    pub max_per_user: usize,
    /// Estimated bytes of all pending plans (`plans.maxTotalMegabytes`).
    pub max_total_bytes: usize,
}

#[derive(Debug)]
struct Pending {
    plan: Arc<Plan>,
    owner_id: UserId,
    bytes: usize,
    /// `Clock::elapsed`.
    last_access: i64,
}

/// The production `PlanStore` (brief 10.4): in memory, lost on restart, TTL from the last access,
/// per-user and total size caps with least-recently-used eviction.
#[derive(Debug)]
pub struct MemoryPlanStore {
    options: MemoryPlanStoreOptions,
    /// From the least to the most recently used; there are at most a few hundred.
    plans: Mutex<Vec<Pending>>,
}

impl MemoryPlanStore {
    pub fn new(options: MemoryPlanStoreOptions) -> Self {
        Self {
            options,
            plans: Mutex::default(),
        }
    }

    /// Estimated bytes held, for tests and diagnostics.
    pub fn total_bytes(&self) -> usize {
        total_bytes(&self.plans())
    }

    fn plans(&self) -> MutexGuard<'_, Vec<Pending>> {
        self.plans.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn is_expired(&self, pending: &Pending, elapsed: i64) -> bool {
        elapsed - pending.last_access > self.options.ttl_ms
    }

    /// The plan as an answer, marked used: it goes to the end.
    fn used(&self, plans: &mut Vec<Pending>, mut pending: Pending, elapsed: i64) -> StoredPlan {
        pending.last_access = elapsed;
        let plan = Arc::clone(&pending.plan);
        plans.push(pending);
        StoredPlan {
            plan,
            expires_at: self.options.clock.now() + self.options.ttl_ms,
        }
    }

    /// Evicts least recently used plans of the owner, then of anyone, never the last one, which was
    /// just stored.
    fn evict(&self, plans: &mut Vec<Pending>, owner_id: &UserId) {
        let is_own = |pending: &Pending| pending.owner_id == *owner_id;
        let own = plans.iter().filter(|pending| is_own(pending)).count();
        let mut surplus = own.saturating_sub(self.options.max_per_user.max(1));
        plans.retain(|pending| {
            let evicted = surplus > 0 && is_own(pending);
            surplus -= usize::from(evicted);
            !evicted
        });
        let mut total = total_bytes(plans);
        let mut left = plans.len();
        plans.retain(|pending| {
            let evicted = total > self.options.max_total_bytes && left > 1;
            left -= 1;
            total -= if evicted { pending.bytes } else { 0 };
            !evicted
        });
    }
}

#[async_trait]
impl PlanStore for MemoryPlanStore {
    async fn put(&self, plan: Arc<Plan>, owner_id: &UserId) -> StoredPlan {
        let elapsed = self.options.clock.elapsed();
        let mut plans = self.plans();
        plans.retain(|pending| pending.plan.id != plan.id);
        let pending = Pending {
            bytes: estimate_plan_bytes(&plan),
            owner_id: owner_id.clone(),
            last_access: elapsed,
            plan,
        };
        let stored = self.used(&mut plans, pending, elapsed);
        self.evict(&mut plans, owner_id);
        stored
    }

    async fn get(&self, id: &PlanId, owner_id: &UserId) -> Result<StoredPlan, DomainError> {
        let elapsed = self.options.clock.elapsed();
        let mut plans = self.plans();
        plans.retain(|pending| pending.plan.id != *id || !self.is_expired(pending, elapsed));
        let place = plans
            .iter()
            .position(|pending| pending.plan.id == *id && pending.owner_id == *owner_id);
        let Some(place) = place else {
            let message = "The plan expired or does not exist";
            return Err(DomainError::new(DomainErrorCode::PlanExpired, message)
                .with_details([("planId", id.as_str().into())]));
        };
        let pending = plans.remove(place);
        Ok(self.used(&mut plans, pending, elapsed))
    }

    async fn holds(&self, id: &PlanId, owner_id: &UserId) -> bool {
        let elapsed = self.options.clock.elapsed();
        self.plans().iter().any(|pending| {
            pending.plan.id == *id
                && pending.owner_id == *owner_id
                && !self.is_expired(pending, elapsed)
        })
    }

    async fn delete(&self, id: &PlanId, owner_id: &UserId) {
        let mut plans = self.plans();
        plans.retain(|pending| pending.plan.id != *id || pending.owner_id != *owner_id);
    }

    async fn sweep(&self) -> usize {
        let elapsed = self.options.clock.elapsed();
        let mut plans = self.plans();
        let before = plans.len();
        plans.retain(|pending| !self.is_expired(pending, elapsed));
        before - plans.len()
    }
}

fn total_bytes(plans: &[Pending]) -> usize {
    plans.iter().map(|pending| pending.bytes).sum()
}

/// A cheap estimate of a plan's memory: names and the content of files to write. It counts as the Node
/// core does (two bytes per character), so both keep the same plans.
pub fn estimate_plan_bytes(plan: &Plan) -> usize {
    let operations = plan.operations.iter();
    let operations: usize = operations
        .map(|operation| 64 + operation_bytes(operation))
        .sum();
    256 + text_bytes(&plan.title) + operations
}

fn operation_bytes(operation: &Operation) -> usize {
    match operation {
        Operation::Mkdir { path } | Operation::Delete { path } => path_bytes(path),
        Operation::Copy { from, to } | Operation::Move { from, to } => {
            path_bytes(from) + path_bytes(to)
        }
        Operation::Rename { path, new_name } => path_bytes(path) + name_bytes(new_name),
        Operation::WriteFile { path, content } => path_bytes(path) + content.len(),
        Operation::EditFile(edit) => {
            let paths: usize = edit.sources().iter().map(path_bytes).sum();
            let parts = edit.pieces.len() + edit.expected.parts.len();
            paths + parts * size_of::<EditPiece>() + edit.content.len() + edit.text_bytes()
        }
        Operation::Plugin(operation) => {
            let paths = operation.inputs.iter().chain(&operation.declared_outputs);
            let input = operation.input.to_text().encode_utf16().count() * 2;
            input + paths.map(path_bytes).sum::<usize>()
        }
    }
}

fn path_bytes(path: &VfsPath) -> usize {
    32 + path.to_string().encode_utf16().count() * 2
}

fn name_bytes(name: &EntryName) -> usize {
    text_bytes(&name.to_text())
}

fn text_bytes(text: &WireText) -> usize {
    text.units().count() * 2
}
