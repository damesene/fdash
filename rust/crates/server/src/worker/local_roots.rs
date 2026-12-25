//! Counterpart of `roots` in `apps/worker/src/main.ts`.

use std::sync::Arc;

use fdash_adapters::vfs::{self, FileCallWatch, LocalRoot};
use fdash_application::ports::{BlockingRoots, Clock};
use fdash_contracts::{WorkerRoot, WorkerRootProvider};
use fdash_core_api::wire::capabilities_from_dto;
use fdash_domain::{DomainError, RootId};
use fdash_job_runtime::worker_runtime::RootSource;

use super::disk_faults::DiskFaults;

/// The local folders the server names, with what it found out about them.
#[derive(Debug)]
pub(super) struct LocalRoots {
    pub(super) clock: Arc<dyn Clock>,
    pub(super) faults: DiskFaults,
}

impl RootSource for LocalRoots {
    fn open(
        &self,
        roots: &[WorkerRoot],
        calls: Option<Arc<FileCallWatch>>,
    ) -> Result<Arc<dyn BlockingRoots>, DomainError> {
        let roots = roots.iter().map(|root| {
            let WorkerRootProvider::Local(local) = &root.provider;
            Ok(LocalRoot {
                id: RootId::parse(&root.id)?,
                os_path: local.os_path.to_string_lossy().as_ref().into(),
                capabilities: capabilities_from_dto(&root.capabilities),
                disk: local.disk,
            })
        });
        let roots = roots.collect::<Result<Vec<_>, DomainError>>()?;
        let calls = calls.unwrap_or_default();
        let roots = vfs::LocalRoots::new(roots, &self.clock, &calls);
        Ok(Arc::new(self.faults.on(roots)))
    }
}
