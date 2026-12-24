//! Counterpart of `packages/adapters-node/src/vfs/local-root-registry.ts`.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::ports::{BlockingRoots, Clock, RenameOptions, RootRegistry, VfsProvider};
use fdash_contracts::{RootConfig, WorkerRoot, WorkerRootProvider, WorkerRootProviderLocal};
use fdash_core_api::wire::capabilities_to_dto;
use fdash_domain::{DomainError, DomainErrorCode, NameCharset, Root, RootId, VfsPath};

use super::FileCallWatch;
use super::local_roots::{LocalRoot, LocalRoots};
use super::pooled_vfs::PooledVfs;
use super::probes::probe_capabilities;

/// The roots of `fdash.yaml` on the local filesystem, for the server.
#[derive(Debug)]
pub struct LocalRootRegistry {
    listed: Vec<Root>,
    os_paths: HashMap<RootId, PathBuf>,
    providers: HashMap<RootId, PooledVfs>,
    roots: Arc<LocalRoots>,
}

impl LocalRootRegistry {
    /// Finds out what the disk of each root can do. Blocks: it is part of the start.
    pub fn open(roots: &[RootConfig], clock: &Arc<dyn Clock>) -> Result<Self, DomainError> {
        let mut listed = Vec::with_capacity(roots.len());
        let mut found = Vec::with_capacity(roots.len());
        for root in roots {
            let id = RootId::parse(&root.id)?;
            let os_path = PathBuf::from(&*root.path.to_string_lossy());
            let mut capabilities = probe_capabilities(&os_path, root.writable);
            // A declaration sets only the characters; UTF-8 and the length stay as probed.
            if root.windows_names == Some(true)
                && let Some(rules) = &mut capabilities.name_rules
            {
                rules.charset = NameCharset::Windows;
            }
            listed.push(Root {
                path: VfsPath::root(id.clone()),
                label: root.label.clone().unwrap_or_else(|| id.as_str().into()),
                capabilities: capabilities.clone(),
            });
            found.push(LocalRoot {
                id,
                os_path,
                capabilities,
            });
        }
        let os_paths = found
            .iter()
            .map(|root| (root.id.clone(), root.os_path.clone()));
        let os_paths = os_paths.collect();
        let roots = LocalRoots::new(found, clock, &Arc::new(FileCallWatch::default()));
        let providers = listed.iter().map(|root| {
            let id = root.path.root_id();
            Ok((id.clone(), PooledVfs::new(roots.provider(id)?)))
        });
        Ok(Self {
            providers: providers.collect::<Result<_, DomainError>>()?,
            listed,
            os_paths,
            roots: Arc::new(roots),
        })
    }

    /// How a job worker reaches a root: its OS path and what was probed.
    pub fn describe_for_worker(&self, id: &RootId) -> Option<WorkerRoot> {
        let root = self.listed.iter().find(|root| root.path.root_id() == id)?;
        let os_path = self.os_paths.get(id)?;
        Some(WorkerRoot {
            id: id.as_str().into(),
            capabilities: capabilities_to_dto(&root.capabilities),
            provider: WorkerRootProvider::Local(WorkerRootProviderLocal {
                os_path: os_path.to_string_lossy().as_ref().into(),
            }),
        })
    }

    fn pooled(&self, id: &RootId) -> Result<&PooledVfs, DomainError> {
        self.providers.get(id).ok_or_else(|| {
            DomainError::new(DomainErrorCode::NotFound, format!("Unknown root '{id}'"))
                .with_details([("rootId", id.as_str().into())])
        })
    }
}

#[async_trait]
impl RootRegistry for LocalRootRegistry {
    fn list(&self) -> &[Root] {
        &self.listed
    }

    fn provider(&self, id: &RootId) -> Result<Arc<dyn VfsProvider>, DomainError> {
        Ok(Arc::new(self.pooled(id)?.clone()))
    }

    async fn same_device(&self, a: &VfsPath, b: &VfsPath) -> bool {
        let Ok(pooled) = self.pooled(a.root_id()) else {
            return false;
        };
        let (roots, a, b) = (Arc::clone(&self.roots), a.clone(), b.clone());
        let same = pooled.threads().run(move || Ok(roots.same_device(&a, &b)));
        same.await.unwrap_or(false)
    }

    async fn same_entry(&self, a: &VfsPath, b: &VfsPath) -> Result<bool, DomainError> {
        let Ok(pooled) = self.pooled(a.root_id()) else {
            return Ok(false);
        };
        let (roots, a, b) = (Arc::clone(&self.roots), a.clone(), b.clone());
        pooled.threads().run(move || roots.same_entry(&a, &b)).await
    }

    async fn rename_across_roots(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: RenameOptions,
    ) -> Result<(), DomainError> {
        let pooled = self.pooled(from.root_id())?;
        let (roots, from, to) = (Arc::clone(&self.roots), from.clone(), to.clone());
        let rename = move || roots.rename_across_roots(&from, &to, &options);
        pooled.threads().run(rename).await
    }

    async fn dispose(&self) {
        // Every call opens what it needs and closes it.
    }
}
