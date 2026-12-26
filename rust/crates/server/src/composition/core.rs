//! Wires the application from its ports. It is cheap: no scanning, no plugin and no process starts here.

use std::sync::{Arc, OnceLock};

use fdash_application::jobs::{
    JobCoordinator, JobCoordinatorDeps, JobCoordinatorLimits, Maintenance,
};
use fdash_application::mounts::{
    CloseChangedMount, PluginMountFactory, PluginMountFactoryDeps, RootResolver,
    RootResolverOptions,
};
use fdash_application::plugins::{
    PluginHostCoordinator, PluginHostCoordinatorDeps, PluginManager, PluginManagerDeps,
    PluginShutdownDeps, PluginTasks, PluginTasksDeps, StoppingPluginDirectory,
};
use fdash_application::ports::{
    AccessPolicy, ApplicationLifecycle, Clock, EventPublisher, IdGenerator, JobRepository, Logger,
    PlanStore, RenditionCache, RootRegistry, TaskSpawner, TextScanner, UserDataKey, UserDataShape,
    UserDataStore, UserSettingsRepository, WorkerPool,
};
use fdash_application::screens::{PluginScreens, PluginScreensDeps};
use fdash_application::use_cases::{UseCaseDeps, UseCaseLimits, UseCases};
use fdash_application::{
    CoreEvent, InstanceConfig, MountsClosedReason, RestartCoordinator, RestartCoordinatorDeps,
};
use fdash_contracts::{USER_DATA_DEFINITIONS, UserDataDefinition};
use fdash_core_api::wire::default_settings;
use fdash_domain::{DomainError, RenditionLimits, UserIdentity};

use super::plugin_adapters::PluginAdapters;

/// How long a mounted archive nobody uses stays open (brief 5.3).
const MOUNT_IDLE_GRACE_MS: i64 = 60_000;
const DAY_MS: i64 = 24 * HOUR_MS;
const HOUR_MS: i64 = 60 * 60 * 1000;

/// Everything the core needs from the outside world, as ports.
#[derive(Debug, Clone)]
pub(super) struct CoreDeps {
    pub(super) access: Arc<dyn AccessPolicy>,
    pub(super) clock: Arc<dyn Clock>,
    pub(super) events: Arc<dyn EventPublisher>,
    pub(super) ids: Arc<dyn IdGenerator>,
    pub(super) jobs: Arc<dyn JobRepository>,
    /// How the application restarts (brief 8.4).
    pub(super) lifecycle: Arc<dyn ApplicationLifecycle>,
    pub(super) logger: Arc<dyn Logger>,
    pub(super) plans: Arc<dyn PlanStore>,
    pub(super) plugins: PluginAdapters,
    pub(super) pool: Arc<dyn WorkerPool>,
    pub(super) rendition_cache: Arc<dyn RenditionCache>,
    pub(super) text_scanner: Arc<dyn TextScanner>,
    pub(super) roots: Arc<dyn RootRegistry>,
    pub(super) settings: Arc<dyn UserSettingsRepository>,
    pub(super) tasks: Arc<dyn TaskSpawner>,
    pub(super) user_data: Arc<dyn UserDataStore>,
}

/// The wired core: the use cases, and what the composition starts, runs from time to time and ends.
#[derive(Debug)]
pub(super) struct Core {
    pub(super) use_cases: UseCases,
    pub(super) coordinator: Arc<JobCoordinator>,
    pub(super) maintenance: Maintenance,
    pub(super) plugins: Arc<PluginManager>,
    pub(super) plugin_hosts: PluginHostCoordinator,
    /// Configured and mounted roots.
    pub(super) mounts: RootResolver,
    pub(super) screens: PluginScreens,
}

impl Core {
    pub(super) fn new(deps: CoreDeps, config: &InstanceConfig) -> Self {
        let plugins = Arc::new(plugin_manager(&deps));
        deps.plugins.store.connect(plugins.clone());
        // An auto-disable or a handshake failure stops the plugin's work like a disable (M5-6).
        let directory = Arc::new(StoppingPluginDirectory::new(
            plugins.clone(),
            Arc::clone(&deps.tasks),
            Arc::clone(&deps.logger),
        ));
        let plugin_hosts = PluginHostCoordinator::new(PluginHostCoordinatorDeps {
            pool: Arc::clone(&deps.plugins.hosts),
            plugins: directory.clone(),
            clock: Arc::clone(&deps.clock),
            logger: Arc::clone(&deps.logger),
            tasks: Arc::clone(&deps.tasks),
            offer: deps.plugins.offer.clone(),
            limits: deps.plugins.limits.clone(),
        });
        let mounts = mounts(&deps, plugins.clone(), &plugin_hosts);
        let coordinator = Arc::new(JobCoordinator::new(JobCoordinatorDeps {
            jobs: Arc::clone(&deps.jobs),
            pool: Arc::clone(&deps.pool),
            roots: Arc::clone(&deps.roots),
            events: Arc::clone(&deps.events),
            clock: Arc::clone(&deps.clock),
            logger: Arc::clone(&deps.logger),
            tasks: Arc::clone(&deps.tasks),
            limits: job_limits(config),
            plugin_tasks: Some(Arc::new(PluginTasks::new(PluginTasksDeps {
                plugins: plugins.clone(),
                roots: Arc::clone(&deps.roots),
                resolver: mounts.clone(),
                jobs: Arc::clone(&deps.jobs),
                plans: Arc::clone(&deps.plans),
                access: Arc::clone(&deps.access),
                ids: Arc::clone(&deps.ids),
                max_write_file_bytes: config.jobs.max_write_file_bytes,
            }))),
        }));
        directory.connect(PluginShutdownDeps {
            jobs: Arc::clone(&deps.jobs),
            scheduler: coordinator.clone(),
            plugin_hosts: Arc::new(plugin_hosts.clone()),
            resolver: mounts.clone(),
            events: Arc::clone(&deps.events),
            downloads: coordinator.clone(),
        });
        let maintenance = maintenance(&deps, config, &coordinator);
        let restart = restart(&deps, &coordinator, &plugins);
        let screens = screens(&deps, &plugin_hosts);
        let use_cases = UseCases::new(UseCaseDeps {
            screens: screens.clone(),
            access: deps.access,
            clock: deps.clock,
            ids: deps.ids,
            events: deps.events,
            logger: deps.logger,
            tasks: deps.tasks,
            limits: UseCaseLimits {
                max_write_file_bytes: config.jobs.max_write_file_bytes,
                max_upload_bytes: max_upload_bytes(config),
                renditions: RenditionLimits::default(),
            },
            roots: deps.roots,
            resolver: mounts.clone(),
            settings: deps.settings,
            settings_defaults: default_settings(),
            user_data: deps.user_data,
            user_data_keys: user_data_keys(),
            plans: deps.plans,
            jobs: deps.jobs,
            scheduler: coordinator.clone(),
            uploads: coordinator.clone(),
            downloads: coordinator.clone(),
            restart: Some(Arc::new(restart)),
            plugins: plugins.clone(),
            plugin_hosts: Arc::new(plugin_hosts.clone()),
            packages: Some(deps.plugins.packages),
            repositories: Some(deps.plugins.repositories),
            plugin_store: deps.plugins.store,
            plugin_settings: deps.plugins.settings,
            plugin_assets: deps.plugins.assets,
            url_signer: deps.plugins.url_signer,
            rendition_cache: deps.rendition_cache,
            text_scanner: deps.text_scanner,
            job_plugins: plugins.clone(),
        });
        Self {
            use_cases,
            coordinator,
            maintenance,
            plugins,
            plugin_hosts,
            mounts,
            screens,
        }
    }

    /// Reads the plugins, then the jobs of the last run. An unreadable plugin state file stops the start
    /// like the other state files (brief 10.2). Pending package changes are applied first (brief 8.4); no
    /// plugin code runs before its first use.
    pub(super) async fn start(&self) -> Result<(), DomainError> {
        self.plugins.load().await?;
        self.coordinator.start().await
    }
}

fn plugin_manager(deps: &CoreDeps) -> PluginManager {
    PluginManager::new(PluginManagerDeps {
        discovery: Arc::clone(&deps.plugins.discovery),
        state: Arc::clone(&deps.plugins.state),
        events: Arc::clone(&deps.events),
        logger: Arc::clone(&deps.logger),
        offer: deps.plugins.offer.clone(),
        packages: Some(Arc::clone(&deps.plugins.packages)),
        kv: Some(Arc::clone(&deps.plugins.kv)),
    })
}

fn screens(deps: &CoreDeps, plugin_hosts: &PluginHostCoordinator) -> PluginScreens {
    PluginScreens::new(PluginScreensDeps {
        hosts: Arc::new(plugin_hosts.clone()),
        events: Arc::clone(&deps.events),
        clock: Arc::clone(&deps.clock),
        tasks: Arc::clone(&deps.tasks),
        logger: Arc::clone(&deps.logger),
    })
}

fn job_limits(config: &InstanceConfig) -> JobCoordinatorLimits {
    JobCoordinatorLimits {
        max_concurrent: config.jobs.max_concurrent,
        max_concurrent_per_root: config.jobs.max_concurrent_per_root,
        fast_lane_slots: config.jobs.fast_lane_slots,
    }
}

/// The sweep of plans and the pruning of jobs (brief 10.3 and 10.4).
fn maintenance(
    deps: &CoreDeps,
    config: &InstanceConfig,
    coordinator: &Arc<JobCoordinator>,
) -> Maintenance {
    Maintenance {
        plans: Arc::clone(&deps.plans),
        jobs: Arc::clone(&deps.jobs),
        scheduler: coordinator.clone(),
        uploads: coordinator.clone(),
        downloads: coordinator.clone(),
        clock: Arc::clone(&deps.clock),
        logger: Arc::clone(&deps.logger),
        job_retention_ms: i64::from(config.jobs.retention_days) * DAY_MS,
        draft_expiry_ms: i64::from(config.jobs.draft_expiry_hours) * HOUR_MS,
    }
}

fn user_data_keys() -> Vec<UserDataKey> {
    let key = |definition: &&UserDataDefinition| UserDataKey {
        key: definition.key.to_owned(),
        shape: match definition.shape {
            fdash_contracts::UserDataShape::Document => UserDataShape::Document,
            fdash_contracts::UserDataShape::Collection => UserDataShape::Collection,
        },
        max_items: definition.max_items,
    };
    USER_DATA_DEFINITIONS.iter().map(key).collect()
}

/// The largest file an upload may write.
pub(super) fn max_upload_bytes(config: &InstanceConfig) -> u64 {
    u64::from(config.uploads.max_file_megabytes) * 1024 * 1024
}

/// The roots with their mounts. A mount whose source changed closes, which only the resolver can do; it is
/// made with the factory that notices the change.
fn mounts(
    deps: &CoreDeps,
    plugins: Arc<PluginManager>,
    plugin_hosts: &PluginHostCoordinator,
) -> RootResolver {
    let made = Arc::new(OnceLock::<RootResolver>::new());
    let (resolver, events) = (Arc::clone(&made), Arc::clone(&deps.events));
    let on_source_changed: CloseChangedMount = Arc::new(move |root| {
        let (resolver, events) = (Arc::clone(&resolver), Arc::clone(&events));
        Box::pin(async move {
            let Some(resolver) = resolver.get() else {
                return;
            };
            let roots = resolver.close(&root).await;
            if !roots.is_empty() {
                let reason = MountsClosedReason::SourceChanged;
                events.publish(CoreEvent::MountsClosed { roots, reason });
            }
        })
    });
    let factory = PluginMountFactory::new(PluginMountFactoryDeps {
        plugins,
        hosts: Arc::new(plugin_hosts.clone()),
        roots: Arc::clone(&deps.roots),
        caller: UserIdentity::owner(),
        on_source_changed,
    });
    let options = RootResolverOptions {
        registry: Arc::clone(&deps.roots),
        factory: Arc::new(factory),
        clock: Arc::clone(&deps.clock),
        tasks: Arc::clone(&deps.tasks),
        idle_grace_ms: MOUNT_IDLE_GRACE_MS,
    };
    made.get_or_init(|| RootResolver::new(options)).clone()
}

fn restart(
    deps: &CoreDeps,
    coordinator: &Arc<JobCoordinator>,
    plugins: &Arc<PluginManager>,
) -> RestartCoordinator {
    let plugins = Arc::clone(plugins);
    RestartCoordinator::new(RestartCoordinatorDeps {
        jobs: coordinator.clone(),
        lifecycle: Arc::clone(&deps.lifecycle),
        events: Arc::clone(&deps.events),
        clock: Arc::clone(&deps.clock),
        logger: Arc::clone(&deps.logger),
        tasks: Arc::clone(&deps.tasks),
        pending_changes: Arc::new(move || plugins.has_pending_changes()),
    })
}
