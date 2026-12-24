//! Counterpart of the mounts in `packages/job-runtime/src/plugin-sandbox/plan-plugins.ts`.

use std::collections::HashMap;
use std::sync::Arc;

use fdash_application::mounts::{PluginMountFactory, PluginMountFactoryDeps};
use fdash_application::ports::{
    BlockingRoots, BlockingVfs, MountOpenRequest, PluginVfsProviderFactory as _, RootRegistry as _,
    VfsProvider,
};
use fdash_domain::{DomainError, RootKey, UserIdentity, VfsPath, mount_chain};
use futures_util::FutureExt as _;

use super::mounted_vfs::MountedVfs;
use super::worker_roots::WorkerRoots;
use super::{PlanSandboxes, SandboxRuntime};

/// The mounted roots a job reads from, open until [`JobMounts::close`].
#[derive(Debug, Default)]
pub struct JobMounts {
    /// Outer mounts before those in them.
    opened: Vec<Arc<dyn VfsProvider>>,
}

impl JobMounts {
    /// The mounts for the threads of the job.
    pub fn blocking(&self, runtime: &SandboxRuntime) -> HashMap<RootKey, Arc<dyn BlockingVfs>> {
        let mounts = self.opened.iter().map(|mount| {
            let vfs = MountedVfs::new(Arc::clone(mount), runtime.handle().clone());
            let vfs: Arc<dyn BlockingVfs> = Arc::new(vfs);
            (mount.root().root_key().clone(), vfs)
        });
        mounts.collect()
    }

    /// Closes the mounts, inner ones first.
    pub async fn close(self) {
        for mount in self.opened.iter().rev() {
            mount.dispose().await;
        }
    }

    fn provider(&self, path: &VfsPath) -> Option<&Arc<dyn VfsProvider>> {
        let mut opened = self.opened.iter();
        opened.find(|mount| mount.root().root_key() == path.root_key())
    }
}

/// Opens every mounted root that `paths` lie in through its provider in a sandbox. An archive inside an
/// archive opens its outer mount first. When one cannot be opened, those opened so far are closed again.
pub async fn open_mounts(
    paths: &[VfsPath],
    roots: Arc<dyn BlockingRoots>,
    sandboxes: &Arc<PlanSandboxes>,
    caller: UserIdentity,
) -> Result<JobMounts, DomainError> {
    let mut mounts = JobMounts::default();
    if paths.iter().all(|path| path.mount().is_none()) {
        return Ok(mounts);
    }
    let roots = Arc::new(WorkerRoots(roots));
    let factory = PluginMountFactory::new(PluginMountFactoryDeps {
        plugins: Arc::clone(sandboxes) as _,
        hosts: Arc::clone(sandboxes) as _,
        roots: Arc::clone(&roots) as _,
        caller,
        // The listing that saw the change fails, and with it what read the mount.
        on_source_changed: Arc::new(|_| async {}.boxed()),
    });
    for spec in paths.iter().flat_map(mount_chain) {
        let root = VfsPath::mount_root(spec.clone())?;
        if mounts.provider(&root).is_some() {
            continue;
        }
        let source = match mounts.provider(&spec.source) {
            Some(outer) => Ok(Arc::clone(outer)),
            None => roots.provider(spec.source.root_id()),
        };
        let opened = match source {
            Ok(source) => {
                let spec = spec.clone();
                factory.open(MountOpenRequest { root, spec, source }).await
            }
            Err(error) => Err(error),
        };
        match opened {
            Ok(mount) => mounts.opened.push(mount),
            Err(error) => {
                mounts.close().await;
                return Err(error);
            }
        }
    }
    Ok(mounts)
}
