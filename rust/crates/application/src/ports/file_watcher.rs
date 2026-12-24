//! Counterpart of `packages/application/src/ports/file-watcher.ts`.

use std::fmt;

use fdash_domain::VfsPath;

/// Called with the watched directory.
pub type WatchListener = Box<dyn Fn(&VfsPath) + Send + Sync>;

/// Watches directories for changes. Only directories visible in open tabs are watched.
///
/// Promises: changes are debounced per directory (250 ms in the default adapter); the listener gets
/// the watched directory, not the individual item; watching the same directory twice is reference
/// counted; failures to watch are logged by the adapter and simply produce no events.
pub trait FileWatcher: fmt::Debug + Send + Sync {
    fn watch(&self, dir: &VfsPath, on_change: WatchListener) -> Watch;
}

/// Ends the watching when it is dropped.
#[must_use = "dropping it ends the watching"]
pub struct Watch(Option<Box<dyn FnOnce() + Send + Sync>>);

impl Watch {
    pub fn new(end: impl FnOnce() + Send + Sync + 'static) -> Self {
        Self(Some(Box::new(end)))
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        if let Some(end) = self.0.take() {
            end();
        }
    }
}

impl fmt::Debug for Watch {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Watch")
    }
}
