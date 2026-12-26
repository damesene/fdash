//! A plan: the operations a job executes, with a conflict policy and where the plan came from.

use std::collections::BTreeSet;

use fdash_json::WireText;

use crate::conflict::ConflictPolicy;
use crate::file_edit::FileEdit;
use crate::ids::PlanId;
use crate::operation::Operation;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlanOrigin {
    Core,
    Plugin { plugin_id: String },
}

/// A list of operations with a conflict policy, executed as a job.
#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    pub id: PlanId,
    pub title: WireText,
    pub origin: PlanOrigin,
    pub operations: Vec<Operation>,
    pub conflict_policy: ConflictPolicy,
}

impl Plan {
    /// True for every plugin plan and every plan containing a delete or an edit. Derived, so it always fits the
    /// operations.
    pub fn requires_confirmation(&self) -> bool {
        matches!(self.origin, PlanOrigin::Plugin { .. })
            || self.operations.iter().any(|operation| {
                matches!(operation, Operation::Delete { .. } | Operation::EditFile(_))
            })
    }

    /// The operations that change a file, with their indexes.
    pub fn edits(&self) -> impl Iterator<Item = (usize, &FileEdit)> {
        let operations = self.operations.iter().enumerate();
        operations.filter_map(|(index, operation)| match operation {
            Operation::EditFile(edit) => Some((index, &**edit)),
            _ => None,
        })
    }

    /// A copy of the plan in which the edits at the given indexes may separate a file from its other
    /// names (the user ticked them in the preview).
    #[must_use]
    pub fn separating_links(&self, agreed: &BTreeSet<usize>) -> Self {
        let mut plan = self.clone();
        for (index, operation) in plan.operations.iter_mut().enumerate() {
            if let Operation::EditFile(edit) = operation {
                edit.may_separate_links = agreed.contains(&index);
            }
        }
        plan
    }

    /// A copy of the plan without the operations at the given indexes (the user deselected them in
    /// the preview). Indexes out of range are refused by the caller's validation, not here.
    #[must_use]
    pub fn without(&self, excluded: &BTreeSet<usize>) -> Self {
        let kept = self.operations.iter().enumerate();
        Self {
            id: self.id.clone(),
            title: self.title.clone(),
            origin: self.origin.clone(),
            operations: kept
                .filter(|(index, _)| !excluded.contains(index))
                .map(|(_, operation)| operation.clone())
                .collect(),
            conflict_policy: self.conflict_policy,
        }
    }
}
