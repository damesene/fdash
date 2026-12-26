//! The forms that plugin commands open: shown, answered or closed.

use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode, FormCheck, FormSchema, FormValues, UserIdentity};
use fdash_json::{Json, JsonObject, WireText};

use super::{InvokePluginCommand, PluginCommandOutcome, UseCaseDeps};
use crate::plugins::{
    NewForm, PendingForms, PluginCaller, PluginCommandContext, PluginFormRequest, PluginView,
};
use crate::ports::AccessAction;

/// A plugin form as the client shows it: no submit command, no plugin context.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginFormView {
    pub id: String,
    pub title: WireText,
    pub schema: FormSchema,
    pub values: FormValues,
}

/// Keeps the form a plugin command opened (brief 8.6) for its answer. The form's command must be one the
/// plugin declares, and its initial values must fit the schema; otherwise the plugin is at fault
/// (`PLUGIN_ERROR`).
pub(super) fn open_plugin_form(
    forms: &PendingForms,
    identity: &UserIdentity,
    plugin: &PluginView,
    request: PluginFormRequest,
    invoked_at: &PluginCommandContext,
) -> Result<PluginFormView, DomainError> {
    let PluginFormRequest {
        title,
        schema,
        initial_values,
        submit_command,
        context,
    } = request;
    let plugin_id = plugin.plugin.id.as_str();
    let refused = |message: String| {
        DomainError::new(DomainErrorCode::PluginError, message)
            .with_details([("pluginId", plugin_id.into())])
    };
    let mut commands = plugin.commands.iter();
    if !commands.any(|command| command.id == submit_command) {
        let message = format!(
            "Plugin '{plugin_id}' opened a form for an undeclared command '{submit_command}'"
        );
        return Err(refused(message));
    }
    let initial = initial_values.unwrap_or_else(|| Json::Object(JsonObject::default()));
    let values = schema
        .check(&initial, FormCheck::Partial)
        .map_err(|error| {
            let details = error.details.as_ref();
            let problems = details.and_then(|details| details.get("problems"));
            let details = [
                ("pluginId", plugin_id.into()),
                ("problems", problems.cloned().unwrap_or_default()),
            ];
            let message = format!("Plugin '{plugin_id}' opened a form with invalid values");
            DomainError::new(DomainErrorCode::PluginError, message).with_details(details)
        })?;
    let opened = forms.open(NewForm {
        owner_id: identity.id.clone(),
        plugin_id: plugin_id.to_owned(),
        title: title.clone(),
        schema: schema.clone(),
        values: values.clone(),
        submit_command,
        context,
        // Another form's answer is not part of where this one was opened.
        invoked_at: PluginCommandContext {
            form_values: None,
            form_context: None,
            ..invoked_at.clone()
        },
    });
    Ok(PluginFormView {
        id: opened.id.clone(),
        title,
        schema,
        values,
    })
}

/// Answers a plugin form (brief 8.6, `POST /plugins/:id/forms/:formId`): the values are checked against
/// the form's schema (`VALIDATION_ERROR` with the problems, the form keeps waiting), then the plugin's
/// chosen command runs where the form was opened, with the values and the plugin's context. Its outcome
/// is that of the command (another form, a plan, a message...).
#[derive(Debug, Clone)]
pub struct SubmitPluginForm {
    deps: Arc<UseCaseDeps>,
    forms: Arc<PendingForms>,
    commands: Arc<InvokePluginCommand>,
}

impl SubmitPluginForm {
    pub(super) fn new(
        deps: &Arc<UseCaseDeps>,
        forms: &Arc<PendingForms>,
        commands: &Arc<InvokePluginCommand>,
    ) -> Self {
        Self {
            deps: Arc::clone(deps),
            forms: Arc::clone(forms),
            commands: Arc::clone(commands),
        }
    }

    pub async fn execute(
        &self,
        caller: &PluginCaller,
        plugin_id: &str,
        form_id: &str,
        values: &Json,
    ) -> Result<PluginCommandOutcome, DomainError> {
        let identity = &caller.identity;
        self.deps
            .check_plugin(identity, AccessAction::Control, plugin_id)
            .await?;
        let closed = || {
            DomainError::new(DomainErrorCode::NotFound, "The form is no longer open")
                .with_details([("formId", form_id.into())])
        };
        let waiting = self.forms.get(&identity.id, plugin_id, form_id);
        let waiting = waiting.ok_or_else(closed)?;
        let form = &waiting.form;
        let values = form.schema.check(values, FormCheck::Complete)?;
        // Of two answers at once only the first runs the command.
        if !self.forms.close(form_id) {
            return Err(closed());
        }
        let context = PluginCommandContext {
            form_values: Some(values),
            form_context: form.context.clone(),
            ..form.invoked_at.clone()
        };
        let command = &form.submit_command;
        let commands = &self.commands;
        commands.execute(caller, plugin_id, command, context).await
    }
}

/// Closes a plugin form unanswered (`DELETE /plugins/:id/forms/:formId`); closing twice is fine.
#[derive(Debug, Clone)]
pub struct CancelPluginForm {
    deps: Arc<UseCaseDeps>,
    forms: Arc<PendingForms>,
}

impl CancelPluginForm {
    pub(super) fn new(deps: &Arc<UseCaseDeps>, forms: &Arc<PendingForms>) -> Self {
        Self {
            deps: Arc::clone(deps),
            forms: Arc::clone(forms),
        }
    }

    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        form_id: &str,
    ) -> Result<(), DomainError> {
        self.deps
            .check_plugin(identity, AccessAction::Control, plugin_id)
            .await?;
        let waiting = self.forms.get(&identity.id, plugin_id, form_id);
        if waiting.is_some() {
            self.forms.close(form_id);
        }
        Ok(())
    }
}
