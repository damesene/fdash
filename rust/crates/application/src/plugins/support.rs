//! What the plugin services and the job coordinator need of each other, as interfaces.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DeviceKind, DomainError, Job, JobResult, PluginId, UserId};
use fdash_json::{Json, WireText};

use super::PluginTaskOutput;
use crate::ports::{PlanPluginsLaunch, PluginHostSpec, PluginRegistry, PluginTaskLaunch};

/// What `PluginHostCoordinator` needs from the plugin manager.
#[async_trait]
pub trait PluginDirectory: fmt::Debug + Send + Sync {
    /// What a host needs to load an enabled plugin; `PLUGIN_ERROR` with its status for another.
    fn host_spec(&self, id: &str) -> Result<PluginHostSpec, DomainError>;

    /// Switches a plugin off after repeated crashes (brief 8.10).
    async fn auto_disable(
        &self,
        id: &str,
        reason: &str,
        crash_count: u32,
    ) -> Result<(), DomainError>;

    /// Marks a plugin that cannot run on this fdash, until the next start.
    async fn fail(&self, id: &str, reason: &str) -> Result<(), DomainError>;
}

/// The plugin manager as far as plan jobs and plugin tasks need it.
pub trait JobPluginDirectory: PluginRegistry + PluginDirectory {}

impl<T: PluginRegistry + PluginDirectory> JobPluginDirectory for T {}

/// What the `JobCoordinator` needs to run plugin tasks; implemented by `PluginTasks`.
#[async_trait]
pub trait PluginTaskSupport: fmt::Debug + Send + Sync {
    /// What the worker needs to run the task's plugin, or why it cannot run now (the plugin was
    /// removed or is not enabled): the job then fails with that error.
    async fn prepare(&self, job: &Job) -> Result<PluginTaskLaunch, DomainError>;

    /// Checks and stores what a succeeded task returned: the plan as a pending plan for the preview
    /// (`JobResult::plan_id`), the report with the job (`JobResult::report`). A plan that fails the
    /// core's checks fails the job.
    async fn complete(&self, job: &Job, output: PluginTaskOutput)
    -> Result<JobResult, DomainError>;

    /// Why an interrupted task cannot be resumed after a restart (its plugin is gone, OQ-5).
    fn interrupted_reason(&self, job: &Job) -> Option<String>;

    /// The plugins a plan job's mounts and plugin operations need; `None` when it needs none.
    async fn prepare_plan(&self, job: &Job) -> Result<Option<PlanPluginsLaunch>, DomainError>;
}

/// A request of plugin code for its stored data: the host imports `kv` and `settings` of the plugin
/// runtime interface (ADR-0023), as the adapter that received them validated them.
#[derive(Debug, Clone, PartialEq)]
pub enum PluginStoreRequest {
    KvGet {
        scope: StoreScope,
        key: WireText,
    },
    KvSet {
        scope: StoreScope,
        key: WireText,
        value: Json,
    },
    KvDelete {
        scope: StoreScope,
        key: WireText,
    },
    KvList {
        scope: StoreScope,
        prefix: Option<WireText>,
    },
    SettingsGet,
}

/// Shared by every user of the instance, or the caller's own.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoreScope {
    Global,
    User,
}

/// Who a request acts for: the plugin and the caller of the plugin call (ADR-0020).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginStoreCaller {
    pub plugin_id: PluginId,
    pub user_id: UserId,
    /// Whose values `settings.get` answers (ADR-0053); without it those of Everywhere.
    pub device: Option<DeviceKind>,
}

/// Served to plugin hosts and plugin task workers by the composition root; implemented by
/// `PluginStore`.
#[async_trait]
pub trait PluginStoreAccess: fmt::Debug + Send + Sync {
    /// The JSON value the import answers; `None` where it answers nothing (an absent key, a change).
    async fn handle(
        &self,
        caller: &PluginStoreCaller,
        request: PluginStoreRequest,
    ) -> Result<Option<Json>, DomainError>;
}
