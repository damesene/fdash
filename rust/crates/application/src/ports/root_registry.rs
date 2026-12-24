//! Counterpart of `packages/application/src/ports/root-registry.ts`.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, Root, RootId, VfsPath};

use super::{RenameOptions, VfsProvider};

/// The configured roots. The set is fixed for the lifetime of the process (roots come from
/// `fdash.yaml`), so `list` and `provider` do not wait.
#[async_trait]
pub trait RootRegistry: fmt::Debug + Send + Sync {
    /// Roots in configuration order.
    fn list(&self) -> &[Root];

    /// The provider of a root, or `NOT_FOUND` for an unknown id.
    fn provider(&self, id: &RootId) -> Result<Arc<dyn VfsProvider>, DomainError>;

    /// True when moving from `a` to `b` can be a single rename (brief 7.5 "same device means a single
    /// rename"), also when they are in different roots on the same filesystem. Always true within one
    /// root of a local provider; false when the registry cannot tell.
    async fn same_device(&self, a: &VfsPath, b: &VfsPath) -> bool;

    /// True when both paths name one directory entry: the same item in the same folder, reached
    /// through other roots, links, mounts or another case of its name. Two hard links of one file are
    /// different entries. `NOT_FOUND` when either is missing. Cheap to avoid: only items with equal
    /// `Entry::identity` can be the same entry.
    async fn same_entry(&self, a: &VfsPath, b: &VfsPath) -> Result<bool, DomainError>;

    /// Moves an item from one root to another with a single rename. Only valid when `same_device` is
    /// true; otherwise fails with `UNSUPPORTED` and the job runtime falls back to copy, verify, delete.
    /// Same error contract as `VfsProvider::rename`.
    async fn rename_across_roots(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: RenameOptions,
    ) -> Result<(), DomainError>;

    /// Disposes every provider. Called once at shutdown.
    async fn dispose(&self);
}
