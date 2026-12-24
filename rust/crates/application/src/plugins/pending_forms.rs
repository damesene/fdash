//! Counterpart of `packages/application/src/plugins/pending-forms.ts`.

use std::sync::{Arc, Mutex, PoisonError};

use fdash_domain::{FormSchema, FormValues, UserId};
use fdash_json::{Json, WireText};

use super::PluginCommandContext;
use crate::ports::{Clock, IdGenerator};

/// How long a form waits for its answer, and how many one user may have open.
const FORM_TTL_MS: i64 = 30 * 60_000;
const MAX_FORMS_PER_OWNER: usize = 20;

/// A form to show to a user (brief 8.6 `openForm`).
#[derive(Debug, Clone, PartialEq)]
pub struct NewForm {
    pub owner_id: UserId,
    pub plugin_id: String,
    pub title: WireText,
    pub schema: FormSchema,
    pub values: FormValues,
    /// The plugin's command the answer goes to, with `context` as its form context.
    pub submit_command: String,
    pub context: Option<Json>,
    /// Where the command that opened the form ran: the answer runs `submit_command` there too.
    pub invoked_at: PluginCommandContext,
}

/// A form that waits for its answer.
#[derive(Debug, Clone, PartialEq)]
pub struct PendingForm {
    pub id: String,
    /// `Clock::elapsed`.
    pub expires_at: i64,
    pub form: NewForm,
}

/// The plugin forms waiting for an answer, in memory (a restart drops them; the user opens the form
/// again). The plugin's `context` and `submit_command` stay here and never reach the browser, so an
/// answer can only run the command the plugin chose. Expired forms are dropped as new ones come;
/// past the cap the oldest of the owner's forms goes.
#[derive(Debug)]
pub struct PendingForms {
    /// Oldest first.
    forms: Mutex<Vec<Arc<PendingForm>>>,
    clock: Arc<dyn Clock>,
    ids: Arc<dyn IdGenerator>,
}

impl PendingForms {
    pub fn new(clock: Arc<dyn Clock>, ids: Arc<dyn IdGenerator>) -> Self {
        Self {
            forms: Mutex::default(),
            clock,
            ids,
        }
    }

    pub fn open(&self, form: NewForm) -> Arc<PendingForm> {
        let now = self.clock.elapsed();
        let opened = Arc::new(PendingForm {
            id: self.ids.next(),
            expires_at: now + FORM_TTL_MS,
            form,
        });
        let is_own = |pending: &PendingForm| pending.form.owner_id == opened.form.owner_id;
        self.change(|forms| {
            forms.retain(|pending| pending.expires_at > now);
            let own = forms.iter().filter(|pending| is_own(pending)).count();
            let mut surplus = (own + 1).saturating_sub(MAX_FORMS_PER_OWNER);
            forms.retain(|pending| {
                let drop = surplus > 0 && is_own(pending);
                surplus -= usize::from(drop);
                !drop
            });
            forms.push(Arc::clone(&opened));
        });
        opened
    }

    /// The owner's form of this plugin, if it still waits.
    pub fn get(
        &self,
        owner_id: &UserId,
        plugin_id: &str,
        form_id: &str,
    ) -> Option<Arc<PendingForm>> {
        let now = self.clock.elapsed();
        self.change(|forms| {
            forms.retain(|pending| pending.id != form_id || pending.expires_at > now);
            let found = forms.iter().find(|pending| {
                pending.id == form_id
                    && pending.form.owner_id == *owner_id
                    && pending.form.plugin_id == plugin_id
            });
            found.cloned()
        })
    }

    /// Whether the form still waited: of two answers to one form only the first closes it.
    pub fn close(&self, form_id: &str) -> bool {
        self.change(|forms| {
            let before = forms.len();
            forms.retain(|pending| pending.id != form_id);
            forms.len() < before
        })
    }

    fn change<T>(&self, change: impl FnOnce(&mut Vec<Arc<PendingForm>>) -> T) -> T {
        change(&mut self.forms.lock().unwrap_or_else(PoisonError::into_inner))
    }
}
