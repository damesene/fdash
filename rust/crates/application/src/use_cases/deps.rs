//! What the use cases need.

use std::sync::Arc;

use fdash_domain::RenditionLimits;
use fdash_json::JsonObject;

use crate::RestartControl;
use crate::mounts::RootResolver;
use crate::plugins::{JobPluginDirectory, PluginAdmin, PluginHosts, PluginStoreAccess};
use crate::ports::{
    AccessPolicy, Clock, DownloadScheduler, EventPublisher, IdGenerator, JobRepository,
    JobScheduler, Logger, PlanStore, PluginAssetReader, PluginPackageManager,
    PluginSettingsRepository, RenditionCache, RootRegistry, TaskSpawner, TextScanner,
    UploadScheduler, UrlSigner, UserDataKey, UserDataStore, UserSettingsRepository,
};
use crate::repositories::PluginRepositories;
use crate::screens::PluginScreens;

/// Everything the use cases need. They share one instance; each takes from it what it uses.
#[derive(Debug, Clone)]
pub struct UseCaseDeps {
    pub access: Arc<dyn AccessPolicy>,
    pub clock: Arc<dyn Clock>,
    pub ids: Arc<dyn IdGenerator>,
    pub events: Arc<dyn EventPublisher>,
    /// Warnings of the rendition cache and plugin failures.
    pub logger: Arc<dyn Logger>,
    /// Runs what must end although who asked went away, such as a render that has begun.
    pub tasks: Arc<dyn TaskSpawner>,
    pub limits: UseCaseLimits,

    pub roots: Arc<dyn RootRegistry>,
    /// Resolves any path, mounts included, to its provider.
    pub resolver: RootResolver,

    pub settings: Arc<dyn UserSettingsRepository>,
    /// What each personal setting is until the user chooses (ADR-0053).
    pub settings_defaults: JsonObject,
    pub user_data: Arc<dyn UserDataStore>,
    /// The keys the modules of the app declared (ADR-0032).
    pub user_data_keys: Vec<UserDataKey>,

    pub plans: Arc<dyn PlanStore>,
    pub jobs: Arc<dyn JobRepository>,
    pub scheduler: Arc<dyn JobScheduler>,
    /// Upload jobs (ADR-0029), of the `JobCoordinator`.
    pub uploads: Arc<dyn UploadScheduler>,
    /// Download jobs (ADR-0033), of the `JobCoordinator`.
    pub downloads: Arc<dyn DownloadScheduler>,
    /// Without it (a core embedded without a lifecycle) restarting is `UNSUPPORTED`.
    pub restart: Option<Arc<dyn RestartControl>>,

    pub plugins: Arc<dyn PluginAdmin>,
    /// Plugin hosts: stopped on disable, called for plugin commands, recycled after a failed render.
    pub plugin_hosts: Arc<dyn PluginHosts>,
    /// Without it installing and removing plugins is `UNSUPPORTED`.
    pub packages: Option<Arc<dyn PluginPackageManager>>,
    /// Without it there are no plugin repositories (ADR-0047).
    pub repositories: Option<Arc<PluginRepositories>>,
    pub plugin_settings: Arc<dyn PluginSettingsRepository>,
    /// What plugins stored, for their pages (ADR-0046).
    pub plugin_store: Arc<dyn PluginStoreAccess>,
    /// Files of plugin pages (brief 8.7).
    pub plugin_assets: Arc<dyn PluginAssetReader>,
    /// Signs capability URLs for file content (C-33).
    pub url_signer: Arc<dyn UrlSigner>,
    /// The opened screens of plugins (ADR-0050).
    pub screens: PluginScreens,
    /// Renditions and their placeholders (ADR-0034).
    pub rendition_cache: Arc<dyn RenditionCache>,
    /// Counts the lines of text files (ADR-0051).
    pub text_scanner: Arc<dyn TextScanner>,
    /// The code of the plugins that open the archives a scan reads from.
    pub job_plugins: Arc<dyn JobPluginDirectory>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UseCaseLimits {
    /// Largest content a `writeFile` step may carry (`jobs.maxWriteFileBytes`).
    pub max_write_file_bytes: u64,
    /// Largest file an upload may write (`uploads.maxFileMegabytes`).
    pub max_upload_bytes: u64,
    pub renditions: RenditionLimits,
}
