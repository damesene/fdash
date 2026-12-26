//! The opened screens of all plugins.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};

use fdash_domain::{DomainError, DomainErrorCode, UserId, UserIdentity};
use fdash_json::Json;
use futures_util::FutureExt as _;

use super::ScreenLink;
use crate::plugins::{PluginCaller, PluginHosts};
use crate::ports::{Clock, EventPublisher, Logger, RunScreen, TaskSpawner};
use crate::{CoreEvent, ScreenChange};

/// Most bytes of an update as JSON text (`SCREEN_LIMITS.updateBytes` of the contracts; `screen-limits.test.ts`
/// compares them).
pub const MAX_SCREEN_UPDATE_BYTES: usize = 512 * 1024;
/// A session nobody was heard of for this long is closed: its window is gone. Open ones say something more often.
const SILENT_MS: i64 = 120_000;
/// Most sessions of all users at a time.
const MOST_SESSIONS: usize = 200;
/// Most updates of one screen within a second; the SDK gathers what a plugin tells by itself.
const MOST_UPDATES: u32 = 200;
const SECOND_MS: i64 = 1_000;

#[derive(Debug, Clone)]
pub struct PluginScreensDeps {
    pub hosts: Arc<dyn PluginHosts>,
    pub events: Arc<dyn EventPublisher>,
    pub clock: Arc<dyn Clock>,
    pub tasks: Arc<dyn TaskSpawner>,
    pub logger: Arc<dyn Logger>,
}

/// A screen to open.
#[derive(Debug, Clone)]
pub struct NewScreen {
    /// Chosen by who opens it.
    pub session: String,
    pub plugin_id: String,
    pub screen_id: String,
    pub opening: Json,
}

/// The opened screens (ADR-0050). Each one is a call into its plugin that runs as long as the screen is open; what the
/// plugin tells becomes events for the user who opened it. Copies share the sessions.
#[derive(Debug, Clone)]
pub struct PluginScreens(Arc<Shared>);

#[derive(Debug)]
struct Shared {
    deps: PluginScreensDeps,
    sessions: Mutex<HashMap<String, Session>>,
}

#[derive(Debug)]
struct Session {
    owner: UserId,
    screen: (String, String),
    link: Arc<ScreenLink>,
    last_heard: i64,
}

/// How many updates came in the running second.
#[derive(Debug, Default)]
struct Rate {
    since: i64,
    count: u32,
}

impl PluginScreens {
    pub fn new(deps: PluginScreensDeps) -> Self {
        let sessions = Mutex::default();
        Self(Arc::new(Shared { deps, sessions }))
    }

    /// Starts the call of the screen; it goes on after this returned. `ALREADY_EXISTS` for a session in use. The settings
    /// it reads are those for the kind of device it was opened on, as long as it is open.
    pub fn open(&self, caller: &PluginCaller, new: NewScreen) -> Result<(), DomainError> {
        let NewScreen {
            session,
            plugin_id,
            screen_id,
            opening,
        } = new;
        let link = Arc::new(self.link(&caller.identity, &session, (&plugin_id, &screen_id)));
        {
            let mut sessions = self.0.sessions();
            if sessions.contains_key(&session) {
                let message = "This screen is open already";
                return Err(DomainError::new(DomainErrorCode::AlreadyExists, message));
            }
            if sessions.len() >= MOST_SESSIONS {
                let message = format!("At most {MOST_SESSIONS} screens of plugins can be open");
                return Err(DomainError::new(DomainErrorCode::Conflict, message));
            }
            let opened = Session {
                owner: caller.identity.id.clone(),
                screen: (plugin_id.clone(), screen_id.clone()),
                link: Arc::clone(&link),
                last_heard: self.0.deps.clock.elapsed(),
            };
            sessions.insert(session.clone(), opened);
        }
        let shared = Arc::clone(&self.0);
        let caller = caller.clone();
        let run = async move {
            let call = RunScreen {
                screen_id,
                opening,
                link: Arc::clone(&link),
            };
            let ended = shared
                .deps
                .hosts
                .call_export(&plugin_id, call.into(), &caller);
            let error = ended.await.err();
            shared
                .sessions()
                .retain(|_, open| !Arc::ptr_eq(&open.link, &link));
            shared.tell(&caller.identity.id, &session, ScreenChange::Ended(error));
        };
        self.0.deps.tasks.spawn(run.boxed());
        Ok(())
    }

    /// Hands messages to the plugin, each with its number. `NOT_FOUND` when the screen is not open any more.
    pub fn send(
        &self,
        caller: &UserIdentity,
        screen: (&str, &str),
        session: &str,
        messages: Vec<(u64, Json)>,
    ) -> Result<(), DomainError> {
        let mut sessions = self.0.sessions();
        let open = sessions.get_mut(session);
        let open = open.filter(|open| open.is(caller, screen)).ok_or_else(|| {
            let message = "This screen is not open any more";
            DomainError::new(DomainErrorCode::NotFound, message)
        })?;
        open.last_heard = self.0.deps.clock.elapsed();
        if !open.link.send(messages) {
            open.link.close();
        }
        Ok(())
    }

    pub fn close(&self, caller: &UserIdentity, screen: (&str, &str), session: &str) {
        let sessions = self.0.sessions();
        if let Some(open) = sessions.get(session).filter(|open| open.is(caller, screen)) {
            open.link.close();
        }
    }

    /// Closes the sessions nobody was heard of for long.
    pub fn sweep(&self) {
        let before = self.0.deps.clock.elapsed() - SILENT_MS;
        let sessions = self.0.sessions();
        for open in sessions.values().filter(|open| open.last_heard < before) {
            open.link.close();
        }
    }

    /// A link whose updates become events; one that says too much is closed. The SDK sends nothing too large, so this is for
    /// plugins made without it.
    fn link(
        &self,
        caller: &UserIdentity,
        session: &str,
        (plugin_id, screen_id): (&str, &str),
    ) -> ScreenLink {
        let shared: Weak<Shared> = Arc::downgrade(&self.0);
        let (owner, session) = (caller.id.clone(), session.to_owned());
        let rate = Mutex::new(Rate::default());
        let fields = [("pluginId", plugin_id), ("screenId", screen_id)];
        let fields = fields.map(|(name, id)| (name.to_owned(), id.into()));
        let logger = self.0.deps.logger.child(fields.into_iter().collect());
        ScreenLink::new(move |update| {
            let Some(shared) = shared.upgrade() else {
                return;
            };
            let now = shared.deps.clock.elapsed();
            let is_flood = rate
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .flows(now);
            if let Some(error) = too_much(is_flood, update.to_text().len()) {
                logger.error(&error.message, []);
                shared.tell(&owner, &session, ScreenChange::Ended(Some(error)));
                if let Some(open) = shared.sessions().get(&session) {
                    open.link.close();
                }
                return;
            }
            shared.tell(&owner, &session, ScreenChange::Update(update));
        })
    }
}

/// Why an update of so many bytes cannot be told. `details.tooMany` says that the screen itself was at fault.
fn too_much(is_flood: bool, bytes: usize) -> Option<DomainError> {
    let kib = |bytes: usize| bytes.div_ceil(1024);
    let (what, message) = if is_flood {
        let message =
            format!("The plugin changed its screen more than {MOST_UPDATES} times within a second");
        ("updates", message)
    } else if bytes > MAX_SCREEN_UPDATE_BYTES {
        let (told, most) = (kib(bytes), kib(MAX_SCREEN_UPDATE_BYTES));
        let message = format!(
            "The plugin told {told} KiB of its screen, and a screen can take {most} KiB at once"
        );
        ("bytes", message)
    } else {
        return None;
    };
    let error = DomainError::new(DomainErrorCode::PluginError, message);
    Some(error.with_details([("tooMany", what.into())]))
}

impl Session {
    fn is(&self, caller: &UserIdentity, (plugin_id, screen_id): (&str, &str)) -> bool {
        self.owner == caller.id && self.screen.0 == plugin_id && self.screen.1 == screen_id
    }
}

impl Rate {
    /// Counts one more and says whether these are too many.
    fn flows(&mut self, now: i64) -> bool {
        if now - self.since >= SECOND_MS {
            *self = Self {
                since: now,
                count: 0,
            };
        }
        self.count += 1;
        self.count > MOST_UPDATES
    }
}

impl Shared {
    fn sessions(&self) -> MutexGuard<'_, HashMap<String, Session>> {
        self.sessions.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn tell(&self, owner: &UserId, session: &str, change: ScreenChange) {
        self.deps.events.publish(CoreEvent::ScreenChanged {
            owner_id: owner.clone(),
            session: session.to_owned(),
            change,
        });
    }
}
