//! No counterpart: the disks that a job on drives is for (ADR-0044). Its worker compares them.

use std::collections::HashSet;

use fdash_domain::{Plan, RootId};

use crate::ports::RootRegistry;

/// The configured roots a plan reads or writes (mounted paths count for their configured root).
pub(super) fn roots_of(plan: Option<&Plan>) -> HashSet<RootId> {
    let operations = plan.map_or(&[][..], |plan| &plan.operations);
    let mut roots = HashSet::new();
    for operation in operations {
        for path in operation.sources().iter().chain(&*operation.writes()) {
            if !roots.contains(path.root_id()) {
                roots.insert(path.root_id().clone());
            }
        }
    }
    roots
}

/// The disks that are in the drives of a plan now, for `Job::disks`. A drive may take its time to answer:
/// not for the coordinator's turn.
pub(super) async fn disks_of(roots: &dyn RootRegistry, plan: Option<&Plan>) -> Vec<(RootId, u64)> {
    let mut disks = Vec::new();
    for id in roots_of(plan) {
        if let Some(number) = roots.disk(&id).await {
            disks.push((id, number));
        }
    }
    disks
}
