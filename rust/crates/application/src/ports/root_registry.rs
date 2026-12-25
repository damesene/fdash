//! Counterpart of `packages/application/src/ports/root-registry.ts`.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, Root, RootId, VfsPath};

use super::{RenameOptions, VfsProvider};

/// The configured roots (`fdash.yaml`), which are fixed for the lifetime of the process, and in the desktop
/// app the drives of the machine, which come and go (ADR-0044).
#[async_trait]
pub trait RootRegistry: fmt::Debug + Send + Sync {
    /// The configured roots in their order, then the drives that are there now.
    async fn list(&self) -> Vec<Root>;

    /// One root, or `NOT_FOUND` for an unknown id. A drive is known also while it is not there.
    fn root(&self, id: &RootId) -> Result<Root, DomainError>;

    /// The provider of a root that [`RootRegistry::root`] knows. Its calls fail while the root is not there.
    fn provider(&self, id: &RootId) -> Result<Arc<dyn VfsProvider>, DomainError>;

    /// The number of the disk that is in a drive now; none for a root that is no drive or does not answer.
    async fn disk(&self, id: &RootId) -> Option<u64>;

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
