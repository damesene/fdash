//! What the tests of the use cases share: the use cases on the real coordinator with fake workers.

use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::ports::{AccessAction, AccessPolicy, AccessResource, ByteSource};
use fdash_application::testing::{
    FakeArchiveFactory, FixedAccessPolicy, InMemoryRootRegistry, InMemoryVfs, TestCore, test_path,
};
use fdash_application::use_cases::{UseCaseDeps, UseCases};
use fdash_application::{
    CoreEvent,
    mounts::{RootResolver, RootResolverOptions},
    ports::{JobListFilter, JobOwner, JobRepository as _, ListOptions, VfsProvider as _},
};
use fdash_domain::{
    DomainError, DomainErrorCode, EntryName, Job, JobId, JobStatus, UserId, UserIdentity,
};
use fdash_json::Json;
use futures_util::{StreamExt as _, TryStreamExt as _, stream};

/// The use cases of a [`TestCore`] and who asks them.
pub(crate) struct Setup {
    pub(crate) core: TestCore,
    pub(crate) use_cases: UseCases,
    pub(crate) owner: UserIdentity,
    pub(crate) roots: Arc<InMemoryRootRegistry>,
}

impl Setup {
    /// Its roots are `roots`; jobs go to the coordinator.
    pub(crate) fn new(roots: impl FnOnce(&TestCore) -> Vec<Arc<InMemoryVfs>>) -> Self {
        Self::with(roots, |_, _| {})
    }

    /// [`Setup::new`] with other dependencies.
    pub(crate) fn with(
        roots: impl FnOnce(&TestCore) -> Vec<Arc<InMemoryVfs>>,
        change: impl FnOnce(&TestCore, &mut UseCaseDeps),
    ) -> Self {
        let core = TestCore::new(FixedAccessPolicy::allow());
        let registry = Arc::new(InMemoryRootRegistry::new(roots(&core)));
        let resolver = RootResolver::new(RootResolverOptions {
            registry: registry.clone(),
            factory: Arc::new(FakeArchiveFactory::new(core.clock.clone())),
            clock: core.clock.clone(),
            tasks: Arc::new(core.tasks.clone()),
            idle_grace_ms: 1000,
        });
        let mut deps = UseCaseDeps {
            roots: registry.clone(),
            resolver,
            scheduler: core.coordinator.clone(),
            ..core.deps()
        };
        change(&core, &mut deps);
        Self {
            use_cases: UseCases::new(deps),
            core,
            owner: UserIdentity::owner(),
            roots: registry,
        }
    }

    pub(crate) fn run<T>(&self, future: impl Future<Output = T>) -> T {
        self.core.run(future)
    }

    pub(crate) fn stored(&self, id: &JobId) -> Result<Job, DomainError> {
        self.run(self.core.jobs.get(id))
    }

    pub(crate) fn status(&self, id: &JobId) -> JobStatus {
        self.stored(id).unwrap().status
    }

    /// Ids of all stored jobs, in alphabetical order.
    pub(crate) fn stored_ids(&self) -> Vec<String> {
        let all = JobListFilter {
            owner: JobOwner::All,
            statuses: None,
            limit: None,
        };
        let jobs = self.run(self.core.jobs.list(all)).unwrap().into_iter();
        sorted(jobs.map(|job| job.id.as_str().to_owned()))
    }

    /// Ids of the jobs workers were started for.
    pub(crate) fn started(&self) -> Vec<JobId> {
        let workers = self.core.workers.workers.all().into_iter();
        workers
            .map(|worker| worker.request.job.id.clone())
            .collect()
    }

    /// Jobs announced as changed.
    pub(crate) fn updated(&self) -> Vec<Arc<Job>> {
        let events = self.core.events.events.all().into_iter();
        let updated = events.filter_map(|event| match event {
            CoreEvent::JobUpdated { job, .. } => Some(job),
            _ => None,
        });
        updated.collect()
    }

    /// Jobs announced as removed, with their owners.
    pub(crate) fn removed(&self) -> Vec<(JobId, UserId)> {
        let events = self.core.events.events.all().into_iter();
        let removed = events.filter_map(|event| match event {
            CoreEvent::JobRemoved { job_id, owner_id } => Some((job_id, owner_id)),
            _ => None,
        });
        removed.collect()
    }

    /// Names in a folder, in alphabetical order.
    pub(crate) fn names(&self, root: &InMemoryVfs, folder: &str) -> Vec<String> {
        let folder = test_path(folder);
        let listing = self
            .run(root.list(&folder, ListOptions::default()))
            .unwrap();
        let entries = listing.entries.iter();
        sorted(entries.map(|entry| entry.path.name().unwrap().to_string()))
    }
}

fn sorted(texts: impl Iterator<Item = String>) -> Vec<String> {
    let mut texts: Vec<_> = texts.collect();
    texts.sort();
    texts
}

/// An empty writable root.
pub(crate) fn root(core: &TestCore, path: &str) -> InMemoryVfs {
    InMemoryVfs::new(&test_path(path), core.clock.clone())
}

pub(crate) fn guest() -> UserIdentity {
    UserIdentity {
        id: UserId::parse("guest").unwrap(),
        display_name: "Guest".to_owned(),
    }
}

pub(crate) fn name(text: &str) -> EntryName {
    EntryName::parse(text).unwrap()
}

pub(crate) fn job_id(text: &str) -> JobId {
    JobId::parse(text).unwrap()
}

pub(crate) fn code<T: std::fmt::Debug>(result: Result<T, DomainError>) -> DomainErrorCode {
    result.unwrap_err().code
}

/// One value of the error's details, as JSON text; empty without it.
pub(crate) fn detail(error: &DomainError, key: &str) -> String {
    let details = error.details.as_ref();
    let value = details.and_then(|details| details.get(key));
    value.map_or_default(Json::to_text)
}

pub(crate) fn bytes(parts: &[&'static str]) -> ByteSource {
    let parts: Vec<_> = parts.iter().map(|part| Ok((*part).into())).collect();
    stream::iter(parts).boxed()
}

pub(crate) async fn text_of(source: ByteSource) -> String {
    let chunks: Vec<_> = source.try_collect().await.unwrap();
    String::from_utf8(chunks.concat()).unwrap()
}

/// Refuses what the test names and allows the rest.
#[derive(Debug)]
pub(crate) struct Refusing(pub(crate) fn(AccessAction, &str) -> bool);

#[async_trait]
impl AccessPolicy for Refusing {
    async fn check(
        &self,
        _: &UserIdentity,
        action: AccessAction,
        resource: AccessResource,
    ) -> Result<(), DomainError> {
        match resource {
            AccessResource::Path(path) if self.0(action, &path.to_string()) => {
                Err(DomainError::new(DomainErrorCode::PermissionDenied, "No"))
            }
            _ => Ok(()),
        }
    }
}
