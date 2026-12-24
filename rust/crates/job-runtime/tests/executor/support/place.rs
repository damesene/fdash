//! Counterpart of `KillableEnv` in `packages/job-runtime/src/test-support/killed-plan.ts`.

use std::sync::Arc;

use fdash_application::ports::{BlockingRoots, Clock, RootRegistry};

/// The roots `media` and `backup`, in memory or on disk.
pub(crate) trait Place {
    /// As a worker sees them.
    fn roots(&self) -> Arc<dyn BlockingRoots>;
    /// As the server sees them.
    fn registry(&self) -> Arc<dyn RootRegistry>;
    fn clock(&self) -> Arc<dyn Clock>;
    /// A new file at `path` in the root `root`, with its folders.
    fn put(&self, root: &str, path: &str, content: &str, mtime_ms: i64);
    fn put_folder(&self, root: &str, path: &str);
}
