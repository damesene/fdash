//! Counterpart of the part of `start-core.ts` that opens what the core keeps: databases, state files and caches.

use std::fs;
use std::path::Path;
use std::sync::Arc;

use fdash_adapters::renditions::{FsRenditionCache, FsRenditionCacheOptions};
use fdash_adapters::server::{
    JsonUserDataStore, JsonUserDataStoreOptions, JsonUserSettingsRepository, MemoryPlanStore,
    MemoryPlanStoreOptions, SqliteDatabase,
};
use fdash_application::InstanceConfig;
use fdash_application::ports::{Clock, Logger};
use fdash_contracts::{FdashConfig, USER_DATA_DEFINITIONS};

use super::start_core::told;

const MEGABYTE: u64 = 1024 * 1024;

/// The settings and the per-user data of features (ADR-0032). An invalid state file stops the start; it is
/// never silently replaced (brief 10.2).
pub(super) async fn user_stores(
    state_dir: &Path,
    logger: &Arc<dyn Logger>,
) -> Result<(JsonUserSettingsRepository, JsonUserDataStore), String> {
    let settings = JsonUserSettingsRepository::new(state_dir);
    let user_data = JsonUserDataStore::new(JsonUserDataStoreOptions {
        folder: state_dir.to_owned(),
        definitions: USER_DATA_DEFINITIONS.to_vec(),
        logger: Arc::clone(logger),
        core_files: vec!["settings.json".to_owned()],
    });
    settings.verify_all().await.map_err(|error| told(&error))?;
    user_data.verify_all().await.map_err(|error| told(&error))?;
    Ok((settings, user_data))
}

/// The job database lives next to the configuration, on a local disk (brief 10.3). The folder may not exist
/// yet on a first start.
pub(super) fn open_database(state_dir: &Path) -> Result<SqliteDatabase, String> {
    let unusable = |reason: &dyn std::fmt::Display| {
        let folder = state_dir.display();
        format!("Cannot open the job database in {folder} (it must be a writable folder): {reason}")
    };
    #[expect(
        clippy::disallowed_methods,
        reason = "once, before the server serves anything"
    )]
    fs::create_dir_all(state_dir).map_err(|error| unusable(&error))?;
    SqliteDatabase::open(&state_dir.join("fdash.db")).map_err(|error| unusable(&error))
}

pub(super) fn plan_store(config: &InstanceConfig, clock: &Arc<dyn Clock>) -> MemoryPlanStore {
    let megabytes = usize::try_from(config.plans.max_total_megabytes).unwrap_or(usize::MAX);
    MemoryPlanStore::new(MemoryPlanStoreOptions {
        clock: Arc::clone(clock),
        ttl_ms: i64::from(config.plans.ttl_minutes) * 60_000,
        max_per_user: config.plans.max_per_user,
        max_total_bytes: megabytes.saturating_mul(1024 * 1024),
    })
}

/// Thumbnails and previews (ADR-0034).
pub(super) fn open_rendition_cache(
    state_dir: &Path,
    config: &FdashConfig,
    clock: &Arc<dyn Clock>,
    logger: &Arc<dyn Logger>,
) -> Result<FsRenditionCache, String> {
    let options = FsRenditionCacheOptions {
        dir: state_dir.join("cache").join("renditions"),
        max_bytes: config.renditions.cache_megabytes.saturating_mul(MEGABYTE),
        clock: Arc::clone(clock),
        logger: logger.child([("component", "renditions".into())].into_iter().collect()),
    };
    FsRenditionCache::open(options).map_err(|error| {
        let folder = state_dir.display();
        format!("Cannot open the cache of renditions in {folder}: {error}")
    })
}
