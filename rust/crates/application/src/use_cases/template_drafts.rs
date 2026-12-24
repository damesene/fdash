//! Counterpart of `packages/application/src/use-cases/template-drafts.ts`.

use fdash_domain::{DomainError, UserIdentity};

use super::UseCaseDeps;
use super::not_ported::not_ported;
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
    let inputs = (deps, identity, plugin_id, version, command_id, template);
    not_ported("create_template_draft", inputs).await
}
