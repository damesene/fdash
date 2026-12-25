//! The plugins that a plan job runs in the sandboxes of its worker (ADR-0013).

use fdash_domain::{
    DomainError, DomainErrorCode, Job, Operation, OutputKind, Plan, ProviderId, UserIdentity,
    mount_chain,
};

use super::JobPluginDirectory;
use crate::ports::{PlanPlugin, PlanPluginsLaunch, StepOutput};

/// The plugins a plan job runs in its worker's sandboxes (ADR-0013): the providers of every mount its
/// paths lie in (copying out of an archive) and the plugins of its plugin operations. `None` for a plan
/// without either. A plugin that is gone or disabled fails the job with `PLUGIN_ERROR`, so it never
/// runs half.
pub(super) async fn plan_plugins_launch(
    plugins: &dyn JobPluginDirectory,
    job: &Job,
) -> Result<Option<PlanPluginsLaunch>, DomainError> {
    let Some(plan) = &job.plan else {
        return Ok(None);
    };
    let mut needed = operation_plugins_of(plan);
    let providers = mount_providers_of(plan);
    if needed.is_empty() && providers.is_empty() {
        return Ok(None);
    }
    let declared_providers = plugins.vfs_providers().await?;
    let declared_operations = plugins.operations().await?;
    for id in &providers {
        let mut declared = declared_providers.iter();
        let found = declared.find(|provider| provider.provider_id == *id);
        let provider = found.ok_or_else(|| no_provider(id))?;
        add(&mut needed, &provider.plugin_id);
    }
    let launch = needed.into_iter().map(|plugin_id| {
        let spec = plugins.host_spec(plugin_id);
        let own_providers = declared_providers
            .iter()
            .filter(|provider| provider.plugin_id == plugin_id);
        let own_operations = declared_operations
            .iter()
            .filter(|operation| operation.plugin_id == plugin_id);
        Ok(PlanPlugin {
            plugin: spec.map_err(|error| unavailable(plugin_id, &error))?,
            providers: own_providers
                .map(|provider| provider.provider_id.clone())
                .collect(),
            operation_outputs: own_operations
                .map(|operation| {
                    (
                        operation.operation_id.clone(),
                        step_output(operation.output),
                    )
                })
                .collect(),
        })
    });
    let plugins = launch.collect::<Result<_, DomainError>>()?;
    let caller = owner_of(job);
    Ok(Some(PlanPluginsLaunch { plugins, caller }))
}

/// Whom a job's plugin code acts for.
pub(super) fn owner_of(job: &Job) -> UserIdentity {
    UserIdentity {
        id: job.owner_id.clone(),
        display_name: job.owner_id.as_str().to_owned(),
    }
}

fn no_provider(id: &ProviderId) -> DomainError {
    let message = format!("No enabled plugin opens files with '{id}'");
    DomainError::new(DomainErrorCode::PluginError, message).with_details([
        ("providerId", id.as_str().into()),
        ("reason", "unavailable".into()),
    ])
}

fn unavailable(plugin_id: &str, error: &DomainError) -> DomainError {
    let reason = match error.code {
        DomainErrorCode::NotFound => "removed",
        _ => "unavailable",
    };
    let message = format!("The plugin '{plugin_id}' is not available");
    DomainError::new(DomainErrorCode::PluginError, message)
        .with_details([("pluginId", plugin_id.into()), ("reason", reason.into())])
}

const fn step_output(output: OutputKind) -> StepOutput {
    match output {
        OutputKind::File => StepOutput::File,
        OutputKind::Directory => StepOutput::Directory,
    }
}

/// The plugins of the plan's operations, each once.
fn operation_plugins_of(plan: &Plan) -> Vec<&str> {
    let mut plugins = Vec::new();
    for operation in &plan.operations {
        if let Operation::Plugin(operation) = operation {
            add(&mut plugins, operation.plugin_id.as_str());
        }
    }
    plugins
}

/// Every provider a path of the plan is mounted through, each once.
fn mount_providers_of(plan: &Plan) -> Vec<ProviderId> {
    let mut providers = Vec::new();
    for operation in &plan.operations {
        for path in operation.sources().iter().chain(&*operation.targets()) {
            for mount in mount_chain(path) {
                add(&mut providers, mount.provider_id.clone());
            }
        }
    }
    providers
}

/// A plan names few plugins, so a list is searched faster than a set.
fn add<T: PartialEq>(items: &mut Vec<T>, item: T) {
    if !items.contains(&item) {
        items.push(item);
    }
}
