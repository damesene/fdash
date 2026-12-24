//! Counterpart of `job-test-deps.ts` and of `build` in `access.test.ts`.

use std::sync::Arc;

use fdash_domain::RenditionLimits;

use super::{
    FakeArchiveFactory, FakeClock, FakeDownloadScheduler, FakeJobScheduler, FakePluginAdmin,
    FakePluginHosts, FakeRestartControl, FakeUploadScheduler, FakeUrlSigner, FixedAccessPolicy,
    InMemoryJobRepository, InMemoryPlanStore, InMemoryPluginAssetReader,
    InMemoryPluginPackageManager, InMemoryPluginSettingsRepository, InMemoryRenditionCache,
    InMemoryRootRegistry, InMemoryUserDataStore, InMemoryUserSettingsRepository, InMemoryVfs,
    RecordingEventPublisher, RecordingLogger, SequentialIds, TestTasks, test_path,
};
use crate::mounts::{RootResolver, RootResolverOptions};
use crate::ports::{JobRepository, UserDataKey, UserDataShape};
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
    pub scheduler: Arc<FakeJobScheduler>,
    pub uploads: Arc<FakeUploadScheduler>,
    pub downloads: Arc<FakeDownloadScheduler>,
    pub restart: Arc<FakeRestartControl>,
    pub plugins: Arc<FakePluginAdmin>,
    pub plugin_hosts: Arc<FakePluginHosts>,
    pub packages: Arc<InMemoryPluginPackageManager>,
    pub plugin_settings: Arc<InMemoryPluginSettingsRepository>,
    pub plugin_assets: Arc<InMemoryPluginAssetReader>,
    pub rendition_cache: Arc<InMemoryRenditionCache>,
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
        let repository = || Arc::clone(&jobs) as Arc<dyn JobRepository>;
        Self {
            access: Arc::new(access),
            events: Arc::default(),
            logger: Arc::default(),
            media: Arc::new(media),
            backup: Arc::new(backup),
            tasks: TestTasks::default(),
            settings: Arc::default(),
            user_data: Arc::new(InMemoryUserDataStore::new(user_data_keys())),
            plans: Arc::new(InMemoryPlanStore::new(clock.clone())),
            scheduler: Arc::new(FakeJobScheduler::new(repository())),
            uploads: Arc::new(FakeUploadScheduler::new(repository())),
            downloads: Arc::new(FakeDownloadScheduler::new(repository())),
            restart: Arc::new(FakeRestartControl::new(clock.clone())),
            plugins: Arc::default(),
            plugin_hosts: Arc::default(),
            packages: Arc::default(),
            plugin_settings: Arc::default(),
            plugin_assets: Arc::default(),
            rendition_cache: Arc::default(),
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
        UseCaseDeps {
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
            user_data: self.user_data.clone(),
            user_data_keys: user_data_keys(),
            plans: self.plans.clone(),
            jobs: self.jobs.clone(),
            scheduler: self.scheduler.clone(),
            uploads: self.uploads.clone(),
            downloads: self.downloads.clone(),
            restart: Some(self.restart.clone()),
            plugins: self.plugins.clone(),
            plugin_hosts: self.plugin_hosts.clone(),
            packages: Some(self.packages.clone()),
            plugin_settings: self.plugin_settings.clone(),
            plugin_assets: self.plugin_assets.clone(),
            url_signer: Arc::new(FakeUrlSigner::default()),
            rendition_cache: self.rendition_cache.clone(),
        }
    }

    pub fn use_cases(&self) -> UseCases {
        UseCases::new(self.deps())
    }

    /// Runs `future` with the tasks it starts.
    pub fn run<T>(&self, future: impl Future<Output = T>) -> T {
        self.tasks.run(future)
    }
}
