//! Counterpart of `packages/application/src/mounts/root-resolver.ts`.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_domain::{
    DomainError, DomainErrorCode, EntryName, MountSpec, PluginId, Root, RootKey, VfsPath,
    mount_chain,
};
use futures_util::FutureExt as _;
use futures_util::future::{self, BoxFuture, Shared};
use tokio::sync::oneshot;

use super::{MountHolder, MountTable};
use crate::ports::{
    Clock, MountOpenRequest, PluginVfsProviderFactory, RootRegistry, TaskSpawner, VfsProvider,
};

type Opened = Result<Arc<dyn VfsProvider>, DomainError>;

#[derive(Debug, Clone)]
pub struct RootResolverOptions {
    pub registry: Arc<dyn RootRegistry>,
    pub factory: Arc<dyn PluginVfsProviderFactory>,
    pub clock: Arc<dyn Clock>,
    /// Runs the opening of a mount to its end, also when whoever asked for it went away: others may
    /// wait for the same mount.
    pub tasks: Arc<dyn TaskSpawner>,
    /// How long an unused mount stays open.
    pub idle_grace_ms: i64,
}

/// The single way use cases and the job coordinator reach a root: configured roots from the
/// `RootRegistry`, mounted roots (archives opened as folders) opened on demand through the
/// `PluginVfsProviderFactory` and kept alive by the [`MountTable`] model. Because a path inside a
/// mount names its source and provider, any path, including one restored from a tab after a restart,
/// resolves without prior registration (ADR-0004). Every method accepts any path in the tree.
#[derive(Debug, Clone)]
pub struct RootResolver {
    options: RootResolverOptions,
    mounts: Arc<Mutex<Mounts>>,
}

#[derive(Debug, Default)]
struct Mounts {
    table: MountTable,
    /// The mounts that are open or being opened.
    open: HashMap<RootKey, Opening>,
}

type Opening = Shared<BoxFuture<'static, Opened>>;

impl RootResolver {
    pub fn new(options: RootResolverOptions) -> Self {
        Self {
            options,
            mounts: Arc::default(),
        }
    }

    /// Configured roots, in configuration order. Mounts are not listed.
    pub fn configured_roots(&self) -> &[Root] {
        self.options.registry.list()
    }

    /// The provider of the tree `path` is in, opening its mount (and outer mounts) when needed.
    pub async fn provider(&self, path: &VfsPath) -> Opened {
        match path.mount() {
            None => self.options.registry.provider(path.root_id()),
            Some(mount) => self.opening(path, mount).await,
        }
    }

    /// The root `path` is in, as the UI shows it; a mount is labelled with its source file's name.
    pub async fn root(&self, path: &VfsPath) -> Result<Root, DomainError> {
        let Some(mount) = path.mount() else {
            let mut roots = self.configured_roots().iter();
            let found = roots.find(|root| root.path.root_id() == path.root_id());
            return found.cloned().ok_or_else(|| {
                DomainError::new(DomainErrorCode::NotFound, "Unknown root")
                    .with_details([("rootId", path.root_id().as_str().into())])
            });
        };
        let provider = self.provider(path).await?;
        let name = mount.source.name();
        let label = name.map_or_else(|| path.root_key().as_str().into(), EntryName::to_text);
        Ok(Root {
            path: path.root_path(),
            label,
            capabilities: provider.capabilities().clone(),
        })
    }

    /// Opens a file as a folder for `holder` and returns the mounted root.
    pub async fn mount(&self, spec: MountSpec, holder: MountHolder) -> Result<Root, DomainError> {
        let path = VfsPath::mount_root(spec)?;
        let root = self.root(&path).await?;
        self.acquire(&path, holder);
        Ok(root)
    }

    /// A job reading from mounted roots holds them until [`RootResolver::release`].
    pub fn acquire(&self, path: &VfsPath, holder: MountHolder) {
        self.mounts().table.acquire(path, holder);
    }

    pub fn release(&self, holder: &MountHolder) {
        self.mounts().table.release(holder, self.now());
    }

    /// Paths a client's tabs show (mounts are taken from them); empty when the client disconnects.
    pub fn set_client_mounts(&self, client_id: &str, paths: &[VfsPath]) {
        let now = self.now();
        self.mounts().table.set_client_mounts(client_id, paths, now);
    }

    /// Disposes mounts unused for longer than the grace period. Returns their root directories.
    pub async fn sweep(&self) -> Vec<VfsPath> {
        let mut closed = Vec::new();
        while let Some(next) = self.next_expired() {
            closed.extend(self.close(&next).await);
        }
        closed
    }

    /// Closes a mount and every mount nested in it, whether held or not (its plugin was disabled, its
    /// source changed). The caller publishes `MountsClosed` so tabs leave them.
    pub async fn close(&self, path: &VfsPath) -> Vec<VfsPath> {
        let mut roots = self.mounts().table.remove(path, self.now());
        if roots.is_empty() {
            roots.push(path.root_path());
        }
        for root in &roots {
            let opening = self.mounts().open.remove(root.root_key());
            if let Some(opening) = opening
                && let Ok(provider) = opening.await
            {
                provider.dispose().await;
            }
        }
        roots
    }

    /// Closes every open mount whose provider belongs to `plugin_id` (the plugin was disabled or
    /// removed), with the mounts nested in them. Returns the closed root directories.
    pub async fn close_mounts_of(&self, plugin_id: &PluginId) -> Vec<VfsPath> {
        let mut closed = Vec::new();
        while let Some(next) = self.outermost_of(plugin_id) {
            closed.extend(self.close(&next).await);
        }
        closed
    }

    /// Mounts currently tracked (for diagnostics and tests).
    pub fn mount_table(&self) -> MountTable {
        self.mounts().table.clone()
    }

    /// Disposes every open mount. Configured roots are disposed by the registry.
    pub async fn dispose(&self) {
        let openings: Vec<_> = self.mounts().open.values().cloned().collect();
        let opened = future::join_all(openings).await;
        let mut roots: Vec<_> = opened
            .iter()
            .flatten()
            .map(|provider| provider.root().clone())
            .collect();
        roots.sort_by_key(|root| std::cmp::Reverse(root.mount_depth()));
        for root in roots {
            self.close(&root).await;
        }
    }

    /// The opening of a mount, which is started once for everyone who asks meanwhile.
    fn opening(&self, path: &VfsPath, mount: &MountSpec) -> Opening {
        let mut mounts = self.mounts();
        if let Some(opening) = mounts.open.get(path.root_key()) {
            return opening.clone();
        }
        let root = path.root_path();
        let (done, opened) = oneshot::channel();
        let stopped = root.clone();
        let opening = opened
            .map(move |opened| opened.unwrap_or_else(|_| Err(stopped_opening(&stopped))))
            .boxed()
            .shared();
        mounts.open.insert(root.root_key().clone(), opening.clone());
        let hold = MountHolder::Opening(root.root_key().clone());
        // Holds the outer mounts while this one opens, so a sweep cannot dispose the provider it reads
        // through (the new mount holds them itself once it is recorded).
        mounts.table.acquire(&mount.source, hold.clone());
        drop(mounts);

        let resolver = self.clone();
        let spec = mount.clone();
        let task = async move {
            let result = resolver.open(&root, spec).await;
            {
                let now = resolver.now();
                let mut mounts = resolver.mounts();
                if result.is_ok() {
                    mounts.table.ensure(&root, now);
                } else {
                    mounts.open.remove(root.root_key());
                }
                mounts.table.release(&hold, now);
            }
            // Nobody waits any more when this fails; the mount stays open for its grace period.
            drop(done.send(result));
        };
        self.options.tasks.spawn(task.boxed());
        opening
    }

    async fn open(&self, root: &VfsPath, spec: MountSpec) -> Opened {
        let source = self.provider(&spec.source).await?;
        let root = root.clone();
        let request = MountOpenRequest { root, spec, source };
        self.options.factory.open(request).await
    }

    fn next_expired(&self) -> Option<VfsPath> {
        let (now, grace) = (self.now(), self.options.idle_grace_ms);
        let expired = self.mounts().table.expired(now, grace);
        expired.into_iter().next()
    }

    fn outermost_of(&self, plugin_id: &PluginId) -> Option<VfsPath> {
        let is_of_plugin = |spec: &&MountSpec| {
            let id = spec.provider_id.as_str().split_once('.');
            id.is_some_and(|(plugin, _)| plugin == plugin_id.as_str())
        };
        let mounts = self.mounts();
        let roots = mounts.table.entries().map(|entry| &entry.root);
        roots
            .filter(|root| mount_chain(root).iter().any(is_of_plugin))
            .min_by_key(|root| root.mount_depth())
            .cloned()
    }

    fn now(&self) -> i64 {
        self.options.clock.elapsed()
    }

    fn mounts(&self) -> MutexGuard<'_, Mounts> {
        self.mounts.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn stopped_opening(root: &VfsPath) -> DomainError {
    DomainError::new(DomainErrorCode::PluginError, "Opening the file stopped")
        .with_details([("root", root.root_key().as_str().into())])
}
