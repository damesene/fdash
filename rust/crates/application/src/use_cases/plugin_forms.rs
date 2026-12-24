//! Counterpart of `packages/application/src/use-cases/plugin-forms.ts`.

use std::sync::Arc;

use fdash_domain::{DomainError, FormSchema, FormValues, UserIdentity};
use fdash_json::{Json, WireText};

use super::not_ported::not_ported;
use super::{InvokePluginCommand, PluginCommandOutcome, UseCaseDeps};
use crate::plugins::PendingForms;

/// A plugin form as the client shows it: no submit command, no plugin context.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginFormView {
    pub id: String,
    pub title: WireText,
    pub schema: FormSchema,
    pub values: FormValues,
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
        identity: &UserIdentity,
        plugin_id: &str,
        form_id: &str,
        values: &Json,
    ) -> Result<PluginCommandOutcome, DomainError> {
        let Self {
            deps,
            forms,
            commands,
        } = self;
        let input = (identity, plugin_id, form_id, values);
        not_ported("SubmitPluginForm", (deps, forms, commands, input)).await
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
        let input = (identity, plugin_id, form_id);
        not_ported("CancelPluginForm", (&self.deps, &self.forms, input)).await
    }
}
