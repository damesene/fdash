//! The draft job that a plugin's command creates from a plan template (ADR-0027).

use std::collections::HashSet;

use fdash_domain::{
    DomainError, DomainErrorCode, JobId, NewJob, PlanTemplateDraft, TemplateOperation,
    UserIdentity, create_template_draft_job,
};

use super::UseCaseDeps;
use crate::JobView;
use crate::plugins::PluginPlanTemplate;

/// The plugin whose command made the template.
#[derive(Debug, Clone, Copy)]
pub(crate) struct TemplateOrigin<'a> {
    pub(crate) plugin_id: &'a str,
    pub(crate) version: &'a str,
    pub(crate) command_id: Option<&'a str>,
}

/// A plugin command's `create-draft` (ADR-0027): checks the template as far as it can before a target
/// is known (the operations are ones the plugin declares, the caller may read every input and the
/// inputs exist) and stores it as a job waiting for Start. Outputs are checked at Start, when the
/// folder is known (`StartDraft`).
pub(crate) async fn create_template_draft(
    deps: &UseCaseDeps,
    identity: &UserIdentity,
    origin: TemplateOrigin<'_>,
    template: PluginPlanTemplate,
) -> Result<JobView, DomainError> {
    let TemplateOrigin {
        plugin_id,
        version,
        command_id,
    } = origin;
    let declared = deps.plugins.operations().await?;
    let known: HashSet<_> = declared
        .iter()
        .filter(|operation| operation.plugin_id == plugin_id)
        .map(|operation| &operation.operation_id)
        .collect();
    for TemplateOperation { operation_id, .. } in &template.operations {
        if !known.contains(operation_id) {
            let message = format!("Plugin '{plugin_id}' declares no operation '{operation_id}'");
            return Err(DomainError::new(DomainErrorCode::PluginError, message)
                .with_details([("pluginId", plugin_id.into())]));
        }
    }
    for path in template.operations.iter().flat_map(|step| &step.inputs) {
        let provider = deps.readable_provider(identity, path).await?;
        provider.stat(path).await?;
    }
    let new = NewJob {
        id: JobId::parse(&deps.ids.next())?,
        owner_id: identity.id.clone(),
        now: deps.clock.now(),
    };
    let draft = PlanTemplateDraft {
        title: template.title,
        plugin_id: plugin_id.to_owned(),
        plugin_version: version.to_owned(),
        operations: template.operations,
        conflict_policy: template.conflict_policy,
    };
    let job = create_template_draft_job(new, draft, command_id.map(str::to_owned))?;
    Ok(deps.scheduler.create_draft(job).await?.into())
}

#[cfg(test)]
mod tests {
    use fdash_domain::{
        ConflictPolicy, DomainError, DomainErrorCode, EntryName, JobDraft, JobStatus, OutputKind,
        TemplateOperation, UserIdentity,
    };
    use fdash_json::Json;

    use super::{TemplateOrigin, create_template_draft};
    use crate::JobView;
    use crate::plugins::{PluginOperationDeclaration, PluginPlanTemplate};
    use crate::testing::{FixedAccessPolicy, TestCore, test_path};

    const ORIGIN: TemplateOrigin<'_> = TemplateOrigin {
        plugin_id: "acme-zip",
        version: "1.1.0",
        command_id: Some("acme-zip.unpack"),
    };

    fn create(core: &TestCore, operation: &str, input: &str) -> Result<JobView, DomainError> {
        let declared = PluginOperationDeclaration {
            plugin_id: "acme-zip".to_owned(),
            operation_id: "unpack".to_owned(),
            title: "Unpack".into(),
            output: OutputKind::Directory,
            input_schema: Json::Null,
            download: None,
        };
        *core.plugins.operations.lock().unwrap() = vec![declared];
        let template = PluginPlanTemplate {
            title: "Unpack a.txt".into(),
            operations: vec![TemplateOperation {
                operation_id: operation.to_owned(),
                input: Json::Null,
                inputs: vec![test_path(input)],
                declared_outputs: vec![vec![EntryName::parse("a").unwrap()]],
            }],
            conflict_policy: ConflictPolicy::Skip,
        };
        let deps = core.deps();
        let owner = UserIdentity::owner();
        core.run(create_template_draft(&deps, &owner, ORIGIN, template))
    }

    #[test]
    fn stores_a_job_that_waits_for_start() {
        let core = TestCore::new(FixedAccessPolicy::allow());
        let job = create(&core, "unpack", "/media/docs/a.txt").unwrap().job;
        assert_eq!(job.status, JobStatus::Draft);
        let Some(JobDraft::PlanTemplate(draft)) = job.draft.as_deref() else {
            panic!("not a template: {job:?}");
        };
        assert_eq!(draft.plugin_id, ORIGIN.plugin_id);
        assert_eq!(draft.plugin_version, ORIGIN.version);
        assert_eq!(core.run(core.deps().jobs.get(&job.id)), Ok(job));
    }

    #[test]
    fn refuses_an_operation_the_plugin_does_not_declare_and_inputs_nobody_can_read() {
        let core = TestCore::new(FixedAccessPolicy::allow());
        let refusal = |created: Result<JobView, DomainError>| created.unwrap_err().code;
        let unknown = create(&core, "pack", "/media/docs/a.txt");
        assert_eq!(refusal(unknown), DomainErrorCode::PluginError);
        let missing = create(&core, "unpack", "/media/docs/b.txt");
        assert_eq!(refusal(missing), DomainErrorCode::NotFound);
        let core = TestCore::new(FixedAccessPolicy::deny());
        let denied = create(&core, "unpack", "/media/docs/a.txt");
        assert_eq!(refusal(denied), DomainErrorCode::PermissionDenied);
    }
}
