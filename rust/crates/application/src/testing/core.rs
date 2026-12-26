//! Everything the use cases need, in memory.

use std::sync::Arc;

use fdash_domain::RenditionLimits;
use fdash_json::{Json, JsonObject};

use super::{
    FakeArchiveFactory, FakeClock, FakeJobScheduler, FakePluginAdmin, FakePluginHosts,
    FakeRepositoryClient, FakeRestartControl, FakeTextScanner, FakeUrlSigner, FakeWorkerPool,
    FixedAccessPolicy, InMemoryJobRepository, InMemoryPlanStore, InMemoryPluginAssetReader,
    InMemoryPluginIndexStore, InMemoryPluginKvStore, InMemoryPluginPackageManager,
    InMemoryPluginSettingsRepository, InMemoryRenditionCache, InMemoryRootRegistry,
    InMemoryUserDataStore, InMemoryUserSettingsRepository, InMemoryVfs, RecordingEventPublisher,
    RecordingLogger, SequentialIds, TEST_REPOSITORY_URL, TestTasks, test_path,
};
use crate::jobs::{JobCoordinator, JobCoordinatorDeps, JobCoordinatorLimits};
use crate::mounts::{RootResolver, RootResolverOptions};
use crate::plugins::{PluginHostOffer, PluginStore};
use crate::ports::{UserDataKey, UserDataShape};
use crate::repositories::{PluginRepositories, PluginRepositoriesDeps, RepositorySource};
use crate::screens::{PluginScreens, PluginScreensDeps};
use crate::use_cases::{UseCaseDeps, UseCaseLimits, UseCases};

/// Everything the use cases need, in memory. A test reaches the fakes through the fields and changes
/// what differs in [`TestCore::deps`].
#[derive(Debug)]
pub struct TestCore {
    pub access: Arc<FixedAccessPolicy>,
    pub clock: Arc<FakeClock>,
    pub events: Arc<RecordingEventPublisher>,
    pub logger: Arc<RecordingLogger>,
    /// The root `media`, with the file `/docs/a.txt` and the folder `/out`.
    pub media: Arc<InMemoryVfs>,
    /// The root `backup`, empty.
    pub backup: Arc<InMemoryVfs>,
    pub tasks: TestTasks,
    pub settings: Arc<InMemoryUserSettingsRepository>,
    /// The document `notes` and the collection `sets`.
    pub user_data: Arc<InMemoryUserDataStore>,
    pub plans: Arc<InMemoryPlanStore>,
    pub jobs: Arc<InMemoryJobRepository>,
    /// What the use cases ask for jobs that need a worker; it only records.
    pub scheduler: Arc<FakeJobScheduler>,
    /// Holds the uploads and downloads, with the jobs in `jobs`. As `scheduler` is a fake, cancelling
    /// one of them needs the coordinator itself.
    pub coordinator: Arc<JobCoordinator>,
    pub workers: Arc<FakeWorkerPool>,
    pub restart: Arc<FakeRestartControl>,
    pub plugins: Arc<FakePluginAdmin>,
    pub plugin_hosts: Arc<FakePluginHosts>,
    pub packages: Arc<InMemoryPluginPackageManager>,
    /// What the repository `fdash` answers.
    pub repository_client: Arc<FakeRepositoryClient>,
    pub index_store: Arc<InMemoryPluginIndexStore>,
    pub plugin_settings: Arc<InMemoryPluginSettingsRepository>,
    pub plugin_kv: Arc<InMemoryPluginKvStore>,
    pub plugin_assets: Arc<InMemoryPluginAssetReader>,
    pub rendition_cache: Arc<InMemoryRenditionCache>,
    pub screens: PluginScreens,
    pub text_scanner: Arc<FakeTextScanner>,
}

/// Two settings: a text and a record.
fn settings_defaults() -> JsonObject {
    let keymap = Json::Object(JsonObject::default());
    [("theme", "system".into()), ("keymap", keymap)]
        .into_iter()
        .collect()
}

fn user_data_keys() -> Vec<UserDataKey> {
    let shapes = [
        ("notes", UserDataShape::Document),
        ("sets", UserDataShape::Collection),
    ];
    let key = |(key, shape): (&str, _)| UserDataKey {
        key: key.to_owned(),
        shape,
        max_items: None,
    };
    shapes.map(key).into()
}

impl TestCore {
    pub fn new(access: FixedAccessPolicy) -> Self {
        let clock = Arc::new(FakeClock::default());
        let media = InMemoryVfs::new(&test_path("/media"), clock.clone());
        media.seed_file("/docs/a.txt", "a").seed_dir("/out");
        let backup = InMemoryVfs::new(&test_path("/backup"), clock.clone());
        let jobs = Arc::new(InMemoryJobRepository::default());
        let events = Arc::new(RecordingEventPublisher::default());
        let logger = Arc::new(RecordingLogger::default());
        let tasks = TestTasks::default();
        let workers = Arc::new(FakeWorkerPool::default());
        let coordinator = JobCoordinator::new(JobCoordinatorDeps {
            jobs: jobs.clone(),
            pool: workers.clone(),
            roots: Arc::new(InMemoryRootRegistry::default()),
            events: events.clone(),
            clock: clock.clone(),
            logger: logger.clone(),
            tasks: Arc::new(tasks.clone()),
            limits: JobCoordinatorLimits {
                max_concurrent: 4,
                max_concurrent_per_root: 2,
                fast_lane_slots: 2,
            },
            plugin_tasks: None,
        });
        let plugin_hosts: Arc<FakePluginHosts> = Arc::default();
        let screens = PluginScreens::new(PluginScreensDeps {
            hosts: plugin_hosts.clone(),
            events: events.clone(),
            clock: clock.clone(),
            tasks: Arc::new(tasks.clone()),
            logger: logger.clone(),
        });
        Self {
            screens,
            access: Arc::new(access),
            events,
            logger,
            media: Arc::new(media),
            backup: Arc::new(backup),
            tasks,
            settings: Arc::default(),
            user_data: Arc::new(InMemoryUserDataStore::new(user_data_keys())),
            plans: Arc::new(InMemoryPlanStore::new(clock.clone())),
            scheduler: Arc::new(FakeJobScheduler::new(jobs.clone())),
            coordinator: Arc::new(coordinator),
            workers,
            restart: Arc::new(FakeRestartControl::new(clock.clone())),
            plugins: Arc::default(),
            plugin_hosts,
            packages: Arc::default(),
            repository_client: Arc::default(),
            index_store: Arc::default(),
            plugin_settings: Arc::default(),
            plugin_kv: Arc::default(),
            plugin_assets: Arc::default(),
            rendition_cache: Arc::default(),
            text_scanner: Arc::default(),
            jobs,
            clock,
        }
    }

    pub fn deps(&self) -> UseCaseDeps {
        let roots = [Arc::clone(&self.media), Arc::clone(&self.backup)];
        let roots = Arc::new(InMemoryRootRegistry::new(roots));
        let resolver = RootResolver::new(RootResolverOptions {
            registry: roots.clone(),
            factory: Arc::new(FakeArchiveFactory::new(self.clock.clone())),
            clock: self.clock.clone(),
            tasks: Arc::new(self.tasks.clone()),
            idle_grace_ms: 1000,
        });
        let plugin_store = PluginStore::new(self.plugin_kv.clone(), self.plugin_settings.clone());
        plugin_store.connect(self.plugins.clone());
        UseCaseDeps {
            screens: self.screens.clone(),
            access: self.access.clone(),
            clock: self.clock.clone(),
            ids: Arc::new(SequentialIds::new("plan")),
            events: self.events.clone(),
            logger: self.logger.clone(),
            tasks: Arc::new(self.tasks.clone()),
            limits: UseCaseLimits {
                max_write_file_bytes: 1024 * 1024,
                max_upload_bytes: 1024 * 1024,
                renditions: RenditionLimits::default(),
            },
            roots,
            resolver,
            settings: self.settings.clone(),
            settings_defaults: settings_defaults(),
            user_data: self.user_data.clone(),
            user_data_keys: user_data_keys(),
            plans: self.plans.clone(),
            jobs: self.jobs.clone(),
            scheduler: self.scheduler.clone(),
            uploads: self.coordinator.clone(),
            downloads: self.coordinator.clone(),
            restart: Some(self.restart.clone()),
            plugins: self.plugins.clone(),
            plugin_hosts: self.plugin_hosts.clone(),
            packages: Some(self.packages.clone()),
            repositories: Some(Arc::new(self.repositories())),
            plugin_settings: self.plugin_settings.clone(),
            plugin_store: Arc::new(plugin_store),
            plugin_assets: self.plugin_assets.clone(),
            url_signer: Arc::new(FakeUrlSigner::default()),
            rendition_cache: self.rendition_cache.clone(),
            text_scanner: self.text_scanner.clone(),
            job_plugins: self.plugins.clone(),
        }
    }

    /// One repository, `fdash`; plugins may need the API 0.6 and the capability `tasks`.
    pub fn repositories(&self) -> PluginRepositories {
        PluginRepositories::new(PluginRepositoriesDeps {
            sources: vec![RepositorySource {
                id: "fdash".to_owned(),
                url: TEST_REPOSITORY_URL.to_owned(),
                is_standard: true,
            }],
            client: self.repository_client.clone(),
            store: self.index_store.clone(),
            clock: self.clock.clone(),
            logger: self.logger.clone(),
            offer: PluginHostOffer {
                api_versions: vec!["0.6.0".to_owned()],
                capabilities: vec!["tasks".to_owned()],
            },
        })
    }

    pub fn use_cases(&self) -> UseCases {
        UseCases::new(self.deps())
    }

    /// Runs `future` with the tasks it starts.
    pub fn run<T>(&self, future: impl Future<Output = T>) -> T {
        self.tasks.run(future)
    }
}
