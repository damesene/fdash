//! Counterpart of `packages/application/src/use-cases/prepare-plan.ts`.

use fdash_domain::{ConflictPolicy, DomainError, EntryName, TransferKind, UserIdentity, VfsPath};

use super::not_ported::not_ported;
use crate::ports::StoredPlan;

/// What the user asked for; each kind becomes a plan through the domain's plan builder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlanRequest {
    Transfer {
        kind: TransferKind,
        sources: Vec<VfsPath>,
        target_dir: VfsPath,
        conflict_policy: ConflictPolicy,
    },
    CreateFolder {
        parent: VfsPath,
        name: EntryName,
    },
    /// A folder tree below `parent` in one job (folders dropped from the computer).
    CreateFolders {
        parent: VfsPath,
        folders: Vec<Vec<EntryName>>,
    },
    Rename {
        path: VfsPath,
        new_name: EntryName,
    },
    Delete {
        paths: Vec<VfsPath>,
    },
}

use_case! {
    /// Builds a plan for a core action (brief 5.3), checks access, validates it, checks that its
    /// paths exist, and keeps it as a pending plan for preview and submission. Nothing changes on
    /// disk.
    PreparePlan
}

impl PreparePlan {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        request: PlanRequest,
    ) -> Result<StoredPlan, DomainError> {
        not_ported("PreparePlan", (&self.deps, identity, request)).await
    }
}
