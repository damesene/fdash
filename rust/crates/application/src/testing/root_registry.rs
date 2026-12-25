//! Roots in memory.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, Root, RootId, VfsPath};

use super::InMemoryVfs;
use crate::ports::{BlockingRoots, BlockingVfs, RenameOptions, RootRegistry, VfsProvider};

/// Roots in memory, in the given order, for the server and for a job worker. Two roots with the same
/// device can be renamed across, unless one is a second mount of the other, as on Linux.
#[derive(Debug, Default)]
pub struct InMemoryRootRegistry {
    roots: Vec<Root>,
    memory: HashMap<RootId, Arc<InMemoryVfs>>,
    providers: HashMap<RootId, Arc<dyn VfsProvider>>,
    blocking: HashMap<RootId, Arc<dyn BlockingVfs>>,
    disks: Mutex<HashMap<RootId, u64>>,
}

impl InMemoryRootRegistry {
    /// The roots, labelled with their ids.
    pub fn new(roots: impl IntoIterator<Item = Arc<InMemoryVfs>>) -> Self {
        let mut registry = Self::default();
        for vfs in roots {
            let path = VfsProvider::root(&*vfs).clone();
            let id = path.root_id().clone();
            registry.roots.push(Root {
                label: id.as_str().into(),
                volume_name: None,
                path,
                capabilities: VfsProvider::capabilities(&*vfs).clone(),
            });
            registry.memory.insert(id, vfs);
        }
        registry
    }

    #[must_use]
    pub fn with_label(mut self, id: &str, label: &str) -> Self {
        let of_id = |root: &&mut Root| root.path.root_id().as_str() == id;
        if let Some(root) = self.roots.iter_mut().find(of_id) {
            root.label = label.into();
        }
        self
    }

    /// Hands out `provider` for its root instead, for example one that fails where a test wants it.
    #[must_use]
    pub fn with_provider(mut self, provider: Arc<dyn VfsProvider>) -> Self {
        let id = provider.root().root_id().clone();
        self.providers.insert(id, provider);
        self
    }

    /// [`InMemoryRootRegistry::with_provider`] for the job worker.
    #[must_use]
    pub fn with_blocking_provider(mut self, provider: Arc<dyn BlockingVfs>) -> Self {
        let id = provider.root().root_id().clone();
        self.blocking.insert(id, provider);
        self
    }

    /// The root is a drive with the disk of this number in it, until another one comes.
    pub fn put_disk(&self, id: &str, number: u64) {
        if let Ok(id) = RootId::parse(id) {
            let disks = self.disks.lock();
            let mut disks = disks.unwrap_or_else(PoisonError::into_inner);
            disks.insert(id, number);
        }
    }

    fn memory(&self, path: &VfsPath) -> Option<&InMemoryVfs> {
        let vfs = self.memory.get(path.root_id())?;
        path.mount().is_none().then_some(vfs)
    }

    fn root(&self, id: &RootId) -> Result<Arc<InMemoryVfs>, DomainError> {
        self.memory.get(id).cloned().ok_or_else(|| unknown_root(id))
    }
}

fn unknown_root(id: &RootId) -> DomainError {
    DomainError::new(DomainErrorCode::NotFound, format!("Unknown root '{id}'"))
        .with_details([("rootId", id.as_str().into())])
}

impl BlockingRoots for InMemoryRootRegistry {
    fn provider(&self, id: &RootId) -> Result<Arc<dyn BlockingVfs>, DomainError> {
        match self.blocking.get(id) {
            Some(provider) => Ok(Arc::clone(provider)),
            None => Ok(self.root(id)?),
        }
    }

    fn same_device(&self, a: &VfsPath, b: &VfsPath) -> bool {
        let devices = (self.memory(a), self.memory(b));
        matches!(devices, (Some(a), Some(b)) if a.device == b.device)
    }

    /// This fake has no hard links, so one identity is one entry.
    fn same_entry(&self, a: &VfsPath, b: &VfsPath) -> Result<bool, DomainError> {
        let identity = |path: &VfsPath| {
            let entry = BlockingRoots::provider(self, path.root_id())?.stat(path)?;
            Ok::<_, DomainError>(entry.identity)
        };
        let (a, b) = (identity(a)?, identity(b)?);
        Ok(a.is_some() && a == b)
    }

    fn rename_across_roots(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: &RenameOptions,
    ) -> Result<(), DomainError> {
        let roots = (self.memory(from), self.memory(to));
        if from.root_key() == to.root_key()
            && let (Some(vfs), _) = roots
        {
            return BlockingVfs::rename(vfs, from, to, options);
        }
        match roots {
            (Some(source), Some(target))
                if source.device == target.device && !source.is_mount && !target.is_mount =>
            {
                let confine_to = options.confine_to.as_ref();
                source.move_to(from, target, to, options.overwrite, confine_to)
            }
            _ => Err(DomainError::new(
                DomainErrorCode::Unsupported,
                "The roots are not on the same device",
            )
            .with_details([
                ("from", from.to_string().into()),
                ("to", to.to_string().into()),
            ])),
        }
    }
}

#[async_trait]
impl RootRegistry for InMemoryRootRegistry {
    async fn list(&self) -> Vec<Root> {
        self.roots.clone()
    }

    fn root(&self, id: &RootId) -> Result<Root, DomainError> {
        let found = self.roots.iter().find(|root| root.path.root_id() == id);
        found.cloned().ok_or_else(|| unknown_root(id))
    }

    fn provider(&self, id: &RootId) -> Result<Arc<dyn VfsProvider>, DomainError> {
        match self.providers.get(id) {
            Some(provider) => Ok(Arc::clone(provider)),
            None => Ok(self.root(id)?),
        }
    }

    async fn disk(&self, id: &RootId) -> Option<u64> {
        let disks = self.disks.lock();
        let disks = disks.unwrap_or_else(PoisonError::into_inner);
        disks.get(id).copied()
    }

    async fn same_device(&self, a: &VfsPath, b: &VfsPath) -> bool {
        BlockingRoots::same_device(self, a, b)
    }

    async fn same_entry(&self, a: &VfsPath, b: &VfsPath) -> Result<bool, DomainError> {
        BlockingRoots::same_entry(self, a, b)
    }

    async fn rename_across_roots(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: RenameOptions,
    ) -> Result<(), DomainError> {
        BlockingRoots::rename_across_roots(self, from, to, &options)
    }

    async fn dispose(&self) {
        for vfs in self.memory.values() {
            vfs.dispose().await;
        }
    }
}
