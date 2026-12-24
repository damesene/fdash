//! Counterpart of `KillableEnv` in `packages/job-runtime/src/test-support/killed-plan.ts`.

use std::sync::Arc;

use fdash_application::ports::{BlockingRoots, Clock, RootRegistry};

/// The root of `/media/a.txt` and the path in it, with its slash.
pub(crate) fn split_root(path: &str) -> (&str, &str) {
    let path = path.strip_prefix('/').unwrap();
    path.split_at(path.find('/').unwrap())
}

/// The roots `media` and `backup`, in memory or on disk.
pub(crate) trait Place {
    /// As a worker sees them.
    fn roots(&self) -> Arc<dyn BlockingRoots>;
    /// As the server sees them.
    fn registry(&self) -> Arc<dyn RootRegistry>;
    fn clock(&self) -> Arc<dyn Clock>;
    /// A new file at `path` in the root `root`, with its folders.
    fn put(&self, root: &str, path: &str, content: &str, mtime_ms: i64);
    /// [`Place::put`] by the whole path, such as `/media/a.txt`.
    fn put_at(&self, path: &str, content: &str, mtime_ms: i64) {
        let (root, in_root) = split_root(path);
        self.put(root, in_root, content, mtime_ms);
    }
    fn put_folder(&self, root: &str, path: &str);
}
