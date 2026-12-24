//! Counterpart of `packages/application/src/plugins/plugin-shutdown.ts`.

use std::sync::{Arc, OnceLock};

use async_trait::async_trait;
use fdash_domain::{
    DomainError, Job, JobKind, JobStatus, Operation, PluginId, VfsPath, mount_chain,
};
use futures_util::FutureExt as _;

use super::{PluginDirectory, PluginHosts};
use crate::mounts::RootResolver;
use crate::ports::{
    DownloadScheduler, EventPublisher, JobListFilter, JobOwner, JobRepository, JobScheduler,
    Logger, PluginHostSpec, TaskSpawner, error_field,
};
use crate::{CoreEvent, MountsClosedReason};

/// What stopping a plugin's work needs.
#[derive(Debug, Clone)]
pub struct PluginShutdownDeps {
    pub jobs: Arc<dyn JobRepository>,
    pub scheduler: Arc<dyn JobScheduler>,
    /// Stops a plugin's host process.
    pub plugin_hosts: Arc<dyn PluginHosts>,
    /// Open mounts; a stopped plugin's mounts close.
    pub resolver: RootResolver,
    pub events: Arc<dyn EventPublisher>,
    /// Download jobs hold what they run in memory (ADR-0033).
    pub downloads: Arc<dyn DownloadScheduler>,
}

/// Everything of a plugin that can no longer run stops (brief 8.4 "Disable"): its active jobs are
/// cancelled (tasks, and plan and download jobs that run its operations or read its mounts), its mounts
/// close (tabs showing them leave, `MountsClosed`) and its host stops. The one place for a disable on
/// request, an auto-disable after crashes and a plugin failed at its handshake (M5-6). Fails when the
/// jobs cannot be read; then nothing was stopped.
pub async fn stop_plugin_work(
    deps: &PluginShutdownDeps,
    plugin_id: &str,
) -> Result<(), DomainError> {
    let active = [
        JobStatus::Queued,
        JobStatus::Running,
        JobStatus::WaitingInput,
    ];
    let filter = JobListFilter {
        owner: JobOwner::All,
        statuses: Some(active.into()),
        limit: None,
    };
    for job in deps.jobs.list(filter).await? {
        let id = job.id.clone();
        let planned = match job.kind {
            JobKind::Download => deps.downloads.planned(job),
            _ => job,
        };
        if uses_plugin(&planned, plugin_id) {
            // One that ended meanwhile needs no cancelling.
            drop(deps.scheduler.cancel(&id).await);
        }
    }
    // A name that is no plugin id has no mounts.
    if let Ok(id) = PluginId::parse(plugin_id) {
        let roots = deps.resolver.close_mounts_of(&id).await;
        if !roots.is_empty() {
            let reason = MountsClosedReason::PluginUnavailable;
            let closed = CoreEvent::MountsClosed { roots, reason };
            deps.events.publish(closed);
        }
    }
    deps.plugin_hosts.stop(plugin_id).await;
    Ok(())
}

/// Whether a job runs the plugin's code: its task, an operation of it, or a path in its mounts.
fn uses_plugin(job: &Job, plugin_id: &str) -> bool {
    let task = job.task.as_ref();
    if task.is_some_and(|task| task.plugin_id == plugin_id) {
        return true;
    }
    let is_in_own_mount = |path: &VfsPath| {
        mount_chain(path).iter().any(|mount| {
            let id = mount.provider_id.as_str().split_once('.');
            id.is_some_and(|(plugin, _)| plugin == plugin_id)
        })
    };
    let mut operations = job.plan.iter().flat_map(|plan| &plan.operations);
    operations.any(|operation| {
        let is_own = matches!(operation, Operation::Plugin(run) if run.plugin_id == plugin_id);
        is_own
            || operation.sources().iter().any(is_in_own_mount)
            || operation.targets().iter().any(is_in_own_mount)
    })
}

/// The plugin directory the host coordinator reports to, with the plugin's work stopped after an
/// auto-disable or a handshake failure, as after a disable on request (M5-6). The new status is stored
/// when the answer comes; the work stops in the background. The coordinator reports from inside a plugin
/// call, and the caller may hold what stopping waits for: a turn of the job coordinator (a finished
/// task's plan is checked in it) or the opening of the mount to close.
#[derive(Debug)]
pub struct StoppingPluginDirectory {
    plugins: Arc<dyn PluginDirectory>,
    tasks: Arc<dyn TaskSpawner>,
    logger: Arc<dyn Logger>,
    shutdown: OnceLock<PluginShutdownDeps>,
}

impl StoppingPluginDirectory {
    pub fn new(
        plugins: Arc<dyn PluginDirectory>,
        tasks: Arc<dyn TaskSpawner>,
        logger: Arc<dyn Logger>,
    ) -> Self {
        Self {
            plugins,
            tasks,
            logger,
            shutdown: OnceLock::new(),
        }
    }

    /// Gives it what stops a plugin's work. That includes the host coordinator, which is made with this
    /// directory; until then no plugin runs, so there is nothing to stop. Later calls change nothing.
    pub fn connect(&self, shutdown: PluginShutdownDeps) {
        self.shutdown.get_or_init(|| shutdown);
    }

    fn stop_work(&self, plugin_id: &str) {
        let Some(shutdown) = self.shutdown.get().cloned() else {
            return;
        };
        let (plugin_id, logger) = (plugin_id.to_owned(), Arc::clone(&self.logger));
        let stop = async move {
            if let Err(error) = stop_plugin_work(&shutdown, &plugin_id).await {
                let fields = [
                    ("pluginId", plugin_id.as_str().into()),
                    ("error", error_field(&error)),
                ];
                logger.error("Could not stop a plugin's work", fields);
            }
        };
        self.tasks.spawn(stop.boxed());
    }
}

#[async_trait]
impl PluginDirectory for StoppingPluginDirectory {
    fn host_spec(&self, id: &str) -> Result<PluginHostSpec, DomainError> {
        self.plugins.host_spec(id)
    }

    async fn auto_disable(
        &self,
        id: &str,
        reason: &str,
        crash_count: u32,
    ) -> Result<(), DomainError> {
        self.plugins.auto_disable(id, reason, crash_count).await?;
        self.stop_work(id);
        Ok(())
    }

    async fn fail(&self, id: &str, reason: &str) -> Result<(), DomainError> {
        self.plugins.fail(id, reason).await?;
        self.stop_work(id);
        Ok(())
    }
}
