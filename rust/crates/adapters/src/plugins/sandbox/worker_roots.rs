//! No counterpart: the Node worker gives its mounts the same registry as its executor (ADR-0040, 1).

use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::ports::{BlockingRoots, RenameOptions, RootRegistry, VfsProvider};
use fdash_domain::{DomainError, DomainErrorCode, Root, RootId, VfsPath};

use crate::vfs::PooledVfs;

/// The roots of a job for its mounts, which read their source files from them.
#[derive(Debug)]
pub(super) struct WorkerRoots(pub(super) Arc<dyn BlockingRoots>);

#[async_trait]
impl RootRegistry for WorkerRoots {
    async fn list(&self) -> Vec<Root> {
        Vec::new()
    }

    fn root(&self, _: &RootId) -> Result<Root, DomainError> {
        Err(only_read())
    }

    fn provider(&self, id: &RootId) -> Result<Arc<dyn VfsProvider>, DomainError> {
        Ok(Arc::new(PooledVfs::new(self.0.provider(id)?)))
    }

    async fn disk(&self, _: &RootId) -> Option<u64> {
        None
    }

    async fn same_device(&self, _: &VfsPath, _: &VfsPath) -> bool {
        false
    }

    async fn same_entry(&self, _: &VfsPath, _: &VfsPath) -> Result<bool, DomainError> {
        Err(only_read())
    }

    async fn rename_across_roots(
        &self,
        _: &VfsPath,
        _: &VfsPath,
        _: RenameOptions,
    ) -> Result<(), DomainError> {
        Err(only_read())
    }

    async fn dispose(&self) {}
}

fn only_read() -> DomainError {
    let message = "The mounts of a job only read their files";
    DomainError::new(DomainErrorCode::Unsupported, message)
}
