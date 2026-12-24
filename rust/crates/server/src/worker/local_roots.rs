//! Counterpart of `roots` in `apps/worker/src/main.ts`.

use std::sync::Arc;

use fdash_adapters::vfs::FileCallWatch;
use fdash_application::ports::BlockingRoots;
use fdash_contracts::WorkerRoot;
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_job_runtime::worker_runtime::RootSource;

/// The local folders the server names. The local file system is not written yet.
#[derive(Debug)]
pub(super) struct LocalRoots;

impl RootSource for LocalRoots {
    fn open(
        &self,
        _roots: &[WorkerRoot],
        _calls: Option<Arc<FileCallWatch>>,
    ) -> Result<Arc<dyn BlockingRoots>, DomainError> {
        let message = "The Rust worker cannot reach files yet";
        Err(DomainError::new(DomainErrorCode::Unsupported, message))
    }
}
