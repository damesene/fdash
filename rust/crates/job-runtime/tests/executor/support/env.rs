//! Counterpart of `setup` in the executor's tests.

use std::sync::Arc;

use fdash_application::ports::{BlockingRoots, Clock, RenameOptions, RootRegistry};
use fdash_application::testing::{FakeClock, InMemoryRootRegistry, InMemoryVfs, test_path};

use super::hooked_roots::{HookedRoots, Moment};
use super::place::{Place, split_root};
use super::tree::{Tree, tree_of};
use fdash_domain::{DomainError, Entry};

/// The roots `media` and `backup` in memory, both with links.
#[derive(Debug, Clone)]
pub(crate) struct Env {
    pub(crate) clock: Arc<FakeClock>,
    pub(crate) media: Arc<InMemoryVfs>,
    pub(crate) backup: Arc<InMemoryVfs>,
    pub(crate) roots: Arc<dyn BlockingRoots>,
    /// The same ones, as the server sees them.
    pub(crate) registry: Arc<dyn RootRegistry>,
}

impl Env {
    /// On two devices.
    pub(crate) fn new(now: i64) -> Self {
        Self::with(now, |vfs| vfs, |vfs| vfs)
    }

    pub(crate) fn on_one_device(now: i64) -> Self {
        Self::with(now, |vfs| vfs, |vfs| vfs.with_device("media"))
    }

    /// With other settings of the two roots.
    pub(crate) fn with(
        now: i64,
        media: impl FnOnce(InMemoryVfs) -> InMemoryVfs,
        backup: impl FnOnce(InMemoryVfs) -> InMemoryVfs,
    ) -> Self {
        let clock = Arc::new(FakeClock::new(now));
        let root = |path| {
            let vfs = InMemoryVfs::new(&test_path(path), clock.clone());
            vfs.with_capabilities(|capabilities| capabilities.supports_symlinks = true)
        };
        let media = Arc::new(media(root("/media")));
        let backup = Arc::new(backup(root("/backup")));
        let all = [Arc::clone(&media), Arc::clone(&backup)];
        let roots = Arc::new(InMemoryRootRegistry::new(all));
        Self {
            roots: roots.clone(),
            registry: roots,
            clock,
            media,
            backup,
        }
    }

    /// Asks `hook` around every call of the roots.
    pub(crate) fn hooked(
        &self,
        hook: impl Fn(Moment<'_>) -> Result<(), DomainError> + Send + Sync + 'static,
    ) -> Self {
        let roots = HookedRoots::new(Arc::clone(&self.roots), hook);
        self.over(roots)
    }

    /// Uses `roots`, which lead to the ones of this environment.
    pub(crate) fn over(&self, roots: HookedRoots) -> Self {
        Self {
            roots: Arc::new(roots),
            ..self.clone()
        }
    }

    fn vfs(&self, root: &str) -> &InMemoryVfs {
        if root == "media" {
            &self.media
        } else {
            &self.backup
        }
    }

    pub(crate) fn stat(&self, path: &str) -> Entry {
        let path = test_path(path);
        let vfs = BlockingRoots::provider(&*self.roots, path.root_id()).unwrap();
        vfs.stat(&path).unwrap()
    }

    pub(crate) fn remove(&self, path: &str) {
        let path = test_path(path);
        let vfs = BlockingRoots::provider(&*self.roots, path.root_id()).unwrap();
        vfs.remove(&path, false).unwrap();
    }

    /// Gives the item at `path` the `identity` of a removed one, as filesystems reuse file numbers.
    pub(crate) fn reuse_identity(&self, path: &str, identity: &str) {
        let (root, in_root) = split_root(path);
        self.vfs(root).reuse_identity(in_root, identity);
    }

    pub(crate) fn rename(&self, from: &str, to: &str) {
        let (from, to) = (test_path(from), test_path(to));
        let vfs = BlockingRoots::provider(&*self.roots, from.root_id()).unwrap();
        vfs.rename(&from, &to, &RenameOptions::default()).unwrap();
    }

    pub(crate) fn link(&self, path: &str, target: &str) {
        let path = test_path(path);
        let vfs = BlockingRoots::provider(&*self.roots, path.root_id()).unwrap();
        vfs.symlink(&path, &test_path(target)).unwrap();
    }

    pub(crate) fn tree(&self) -> Tree {
        tree_of(&*self.roots)
    }
}

impl Place for Env {
    fn roots(&self) -> Arc<dyn BlockingRoots> {
        Arc::clone(&self.roots)
    }

    fn registry(&self) -> Arc<dyn RootRegistry> {
        Arc::clone(&self.registry)
    }

    fn clock(&self) -> Arc<dyn Clock> {
        self.clock.clone()
    }

    fn put(&self, root: &str, path: &str, content: &str, mtime_ms: i64) {
        self.vfs(root)
            .seed_file_at(path, content.to_owned(), mtime_ms);
    }

    fn put_folder(&self, root: &str, path: &str) {
        self.vfs(root).seed_dir(path);
    }
}
