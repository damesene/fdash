//! The ports in memory, for tests of this crate and of the crates that use it (feature `testing`).
//! `InstanceConfig::default()` is the configuration of tests.

mod archive_factory;
mod clock;
mod core;
mod finished_jobs;
mod identity;
mod job_repository;
mod job_scheduler;
mod package_manager;
mod page_fakes;
mod plan_store;
mod plugin_admin;
mod plugin_fakes;
mod plugin_host_pool;
mod plugin_repositories;
mod recorded_steps;
mod recording;
mod rendition_cache;
mod restart;
mod root_registry;
mod settings;
mod tasks;
mod text_scanner;
mod transport;
mod tree;
mod user_data;
mod vfs;
mod worker_pool;

use fdash_domain::VfsPath;

pub use self::core::TestCore;
pub use archive_factory::FakeArchiveFactory;
pub use clock::{FakeClock, SequentialIds};
pub use identity::{FakeIdentityProvider, FixedAccessPolicy, HeldIdentityProvider};
pub use job_repository::InMemoryJobRepository;
pub use job_scheduler::FakeJobScheduler;
pub use package_manager::InMemoryPluginPackageManager;
pub use page_fakes::{FakeUrlSigner, InMemoryPluginAssetReader};
pub use plan_store::InMemoryPlanStore;
pub use plugin_admin::{FakePluginAdmin, FakePluginHosts, test_plugin};
pub use plugin_fakes::{
    InMemoryPluginDiscovery, InMemoryPluginKvStore, InMemoryPluginSettingsRepository,
    InMemoryPluginStateRepository, discovered, test_manifest,
};
pub use plugin_host_pool::{FakePluginHostPool, default_answer, timed_out};
pub use plugin_repositories::{
    FakeRepositoryClient, InMemoryPluginIndexStore, TEST_REPOSITORY_URL, indexed_plugin,
    offered_version, plugin_index, withdrawn_version,
};
pub use recorded_steps::recorded_steps_of;
pub use recording::{LogRecord, Recording, RecordingEventPublisher, RecordingLogger};
pub use rendition_cache::InMemoryRenditionCache;
pub use restart::FakeRestartControl;
pub use root_registry::InMemoryRootRegistry;
pub use settings::InMemoryUserSettingsRepository;
pub use tasks::{TestTasks, run};
pub use text_scanner::FakeTextScanner;
pub use transport::{InMemoryTransport, transport_pair};
pub use tree::CreationTimes;
pub use user_data::InMemoryUserDataStore;
pub use vfs::{Identities, InMemoryVfs};
pub use worker_pool::{FakeSearch, FakeWorker, FakeWorkerPool};

/// A path from its text form (`/media/a/b`).
///
/// # Panics
/// When it is not a path.
pub fn test_path(text: &str) -> VfsPath {
    VfsPath::parse_text(text).expect("a path")
}
