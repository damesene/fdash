//! Plugin tasks as jobs: what a task runs and what becomes of its output (ADR-0024).

use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{
    DomainError, DomainErrorCode, Job, JobKind, JobReport, JobResult, JobTask, Plan, PlanId,
    PlanOrigin, UserIdentity,
};
use fdash_json::{Json, from_integer};

use super::plan_plugins::{owner_of, plan_plugins_launch};
use super::{
    JobPluginDirectory, PluginFileAccess, PluginPlanDraft, PluginTaskOutput, PluginTaskSupport,
    ReportTable,
};
use crate::mounts::RootResolver;
use crate::ports::{
    AccessAction, AccessPolicy, AccessResource, IdGenerator, JobRepository, PlanPluginsLaunch,
    PlanStore, PluginTaskLaunch, RootRegistry, StoredPlan,
};
use crate::use_cases::{PlanChecks, check_plan};

/// Most rows and columns of a plugin report (brief 8.6; the contract enforces the same).
pub const MAX_REPORT_ROWS: usize = 10_000;
const MAX_REPORT_COLUMNS: usize = 32;

#[derive(Debug, Clone)]
pub struct PluginTasksDeps {
    pub plugins: Arc<dyn JobPluginDirectory>,
    pub roots: Arc<dyn RootRegistry>,
    pub resolver: RootResolver,
    pub jobs: Arc<dyn JobRepository>,
    pub plans: Arc<dyn PlanStore>,
    pub access: Arc<dyn AccessPolicy>,
    pub ids: Arc<dyn IdGenerator>,
    /// Largest content a `writeFile` step may carry (`jobs.maxWriteFileBytes`).
    pub max_write_file_bytes: u64,
}

/// Plugin tasks as jobs (brief 8.1, 8.5, ADR-0024): which plugin code a task runs and what it may read,
/// and what becomes of its result. The plugin never changes files: its plan is stored as a pending plan
/// that the user previews and confirms (a plugin's plan always needs confirmation), and only then the
/// core runs it as an ordinary plan job.
#[derive(Debug, Clone)]
pub struct PluginTasks {
    deps: PluginTasksDeps,
}

impl PluginTasks {
    pub fn new(deps: PluginTasksDeps) -> Self {
        Self { deps }
    }

    async fn launch(&self, job: &Job, task: &JobTask) -> Result<PluginTaskLaunch, DomainError> {
        let deps = &self.deps;
        let plugin_id = task.plugin_id.as_str();
        let plugin = deps.plugins.host_spec(plugin_id).map_err(|error| {
            if error.code != DomainErrorCode::NotFound {
                return error;
            }
            let message = format!("The plugin '{plugin_id}' is not installed");
            DomainError::new(DomainErrorCode::PluginError, message)
                .with_details([("pluginId", plugin_id.into()), ("reason", "removed".into())])
        })?;
        let permissions = &deps.plugins.get(plugin_id).await?.permissions;
        let caller = owner_of(job);
        let mut readable_roots = Vec::new();
        if permissions.fs == PluginFileAccess::Read {
            for root in deps.roots.list().await {
                let root_id = root.path.root_id();
                let resource = AccessResource::Root(root_id.clone());
                let action = AccessAction::Read;
                if deps.access.check(&caller, action, resource).await.is_ok() {
                    readable_roots.push(root_id.clone());
                }
            }
        }
        Ok(PluginTaskLaunch {
            plugin,
            readable_roots,
            network: permissions.network.clone(),
            caller,
        })
    }
}

#[async_trait]
impl PluginTaskSupport for PluginTasks {
    async fn prepare(&self, job: &Job) -> Result<PluginTaskLaunch, DomainError> {
        let task = job.task.as_ref().ok_or_else(|| {
            let message = "The job has no task";
            DomainError::new(DomainErrorCode::ValidationError, message)
                .with_details([("jobId", job.id.as_str().into())])
        })?;
        self.launch(job, task).await
    }

    async fn complete(
        &self,
        job: &Job,
        output: PluginTaskOutput,
    ) -> Result<JobResult, DomainError> {
        let deps = &self.deps;
        let mut result = JobResult::default();
        if let Some(report) = output.report {
            check_report(&report)?;
            deps.jobs.save_report(&job.id, &report).await?;
            result.report = Some(JobReport {
                rows: report.rows.len().try_into().unwrap_or(u64::MAX),
                title: report.title,
            });
        }
        if let Some(draft) = output.plan {
            let checks = PlanChecks {
                access: &*deps.access,
                resolver: &deps.resolver,
                plugins: &*deps.plugins,
                max_write_file_bytes: deps.max_write_file_bytes,
            };
            let plugin_id = job.task.as_ref().map(|task| task.plugin_id.clone());
            let id = PlanId::parse(&deps.ids.next())?;
            let plan = plugin_plan(id, plugin_id.unwrap_or_default(), draft);
            let owner = owner_of(job);
            let stored = store_plan(checks, &*deps.plans, &owner, plan).await?;
            result.plan_id = Some(stored.plan.id.clone());
        }
        Ok(result)
    }

    fn interrupted_reason(&self, job: &Job) -> Option<String> {
        let task = job.task.as_ref();
        let task = task.filter(|_| job.kind == JobKind::PluginTask)?;
        let spec = self.deps.plugins.host_spec(&task.plugin_id);
        let is_gone = spec.is_err_and(|error| error.code == DomainErrorCode::NotFound);
        is_gone.then(|| format!("The plugin '{}' was removed", task.plugin_id))
    }

    async fn prepare_plan(&self, job: &Job) -> Result<Option<PlanPluginsLaunch>, DomainError> {
        plan_plugins_launch(&*self.deps.plugins, job).await
    }
}

/// The plan a plugin proposed (brief 9), with the origin `Plugin`, so it always needs confirmation.
pub(crate) fn plugin_plan(id: PlanId, plugin_id: String, draft: PluginPlanDraft) -> Plan {
    Plan {
        id,
        title: draft.title,
        origin: PlanOrigin::Plugin { plugin_id },
        operations: draft.operations,
        conflict_policy: draft.conflict_policy,
    }
}

/// Makes a plan a pending plan of the user, after the same access, validation and path checks as a core
/// plan.
async fn store_plan(
    checks: PlanChecks<'_>,
    plans: &dyn PlanStore,
    owner: &UserIdentity,
    plan: Plan,
) -> Result<StoredPlan, DomainError> {
    let plan = check_plan(checks, owner, plan).await?;
    Ok(plans.put(plan, &owner.id).await)
}

fn check_report(report: &ReportTable) -> Result<(), DomainError> {
    let rows = report.rows.len();
    if rows > MAX_REPORT_ROWS {
        let message = format!("A report may have at most {MAX_REPORT_ROWS} rows");
        let rows = Json::Number(from_integer(i64::try_from(rows).unwrap_or(i64::MAX)));
        return Err(
            DomainError::new(DomainErrorCode::PluginError, message).with_details([("rows", rows)])
        );
    }
    if !(1..=MAX_REPORT_COLUMNS).contains(&report.columns.len()) {
        let message = format!("A report has 1 to {MAX_REPORT_COLUMNS} columns");
        return Err(DomainError::new(DomainErrorCode::PluginError, message));
    }
    Ok(())
}
