//! Hands the events of the core to its subscribers.

use std::any::Any;
use std::fmt;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};

use fdash_application::CoreEvent;
use fdash_application::ports::{EventPublisher, Logger};

type Listener = Arc<dyn Fn(&CoreEvent) + Send + Sync>;

/// The subscribers with their numbers, in the order they came.
#[derive(Default)]
struct Listeners {
    last: u64,
    active: Vec<(u64, Listener)>,
}

/// Synchronous in-process fan-out of core events. The transport subscribes; a subscriber that panics
/// is logged and never affects the publisher or other subscribers.
pub struct InProcessEventBus {
    listeners: Arc<Mutex<Listeners>>,
    logger: Arc<dyn Logger>,
}

impl InProcessEventBus {
    pub fn new(logger: Arc<dyn Logger>) -> Self {
        Self {
            listeners: Arc::default(),
            logger,
        }
    }

    /// Calls `listener` with every event until the subscription is dropped. It runs in the
    /// publisher's thread and must not wait.
    pub fn subscribe(&self, listener: impl Fn(&CoreEvent) + Send + Sync + 'static) -> Subscription {
        let mut listeners = lock(&self.listeners);
        listeners.last += 1;
        let number = listeners.last;
        listeners.active.push((number, Arc::new(listener)));
        Subscription {
            listeners: Arc::downgrade(&self.listeners),
            number,
        }
    }
}

impl EventPublisher for InProcessEventBus {
    fn publish(&self, event: CoreEvent) {
        // Without the lock, so a subscriber may subscribe, unsubscribe and publish.
        let active = lock(&self.listeners).active.clone();
        for (_, listener) in active {
            if let Err(panic) = catch_unwind(AssertUnwindSafe(|| listener(&event))) {
                let fields = [
                    ("eventType", event_type(&event).into()),
                    ("error", panic_text(panic.as_ref()).into()),
                ];
                self.logger.error("Event subscriber failed", fields);
            }
        }
    }
}

impl fmt::Debug for InProcessEventBus {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let count = lock(&self.listeners).active.len();
        write!(formatter, "InProcessEventBus({count} subscribers)")
    }
}

/// Ends when it is dropped.
#[must_use = "dropping it ends the subscription"]
pub struct Subscription {
    listeners: Weak<Mutex<Listeners>>,
    number: u64,
}

impl Drop for Subscription {
    fn drop(&mut self) {
        if let Some(listeners) = self.listeners.upgrade() {
            let mut listeners = lock(&listeners);
            listeners
                .active
                .retain(|(number, _)| *number != self.number);
        }
    }
}

impl fmt::Debug for Subscription {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "Subscription({})", self.number)
    }
}

/// What a panic said.
pub(super) fn panic_text(panic: &(dyn Any + Send)) -> String {
    let text = panic.downcast_ref::<&str>().map(|text| (*text).to_owned());
    text.or_else(|| panic.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "panic".to_owned())
}

/// The name of the event in the Node core, for the log.
fn event_type(event: &CoreEvent) -> &'static str {
    match event {
        CoreEvent::JobUpdated { .. } => "job.updated",
        CoreEvent::JobRemoved { .. } => "job.removed",
        CoreEvent::JobProgress { .. } => "job.progress",
        CoreEvent::JobQuestion { .. } => "job.question",
        CoreEvent::PluginsChanged => "plugins.changed",
        CoreEvent::PluginSettingsChanged { .. } => "plugin.settings.changed",
        CoreEvent::SettingsChanged { .. } => "settings.changed",
        CoreEvent::UserDataChanged { .. } => "userData.changed",
        CoreEvent::ScreenChanged { .. } => "screen.changed",
        CoreEvent::Restart(_) => "system.restart",
        CoreEvent::MountsClosed { .. } => "mounts.closed",
    }
}

fn lock(listeners: &Mutex<Listeners>) -> MutexGuard<'_, Listeners> {
    listeners.lock().unwrap_or_else(PoisonError::into_inner)
}
