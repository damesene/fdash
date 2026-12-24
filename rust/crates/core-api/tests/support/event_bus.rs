//! Counterpart of `eventBus` in `event-session.test.ts`.

use std::collections::HashMap;
use std::fmt;
use std::sync::{Arc, Mutex, PoisonError};

use fdash_application::CoreEvent;
use fdash_core_api::{EventListener, EventSource, EventSubscription};

type Listeners = Arc<Mutex<HashMap<usize, Arc<EventListener>>>>;

/// An event bus the test publishes to by hand.
#[derive(Default)]
pub(crate) struct TestEvents(Listeners);

struct Subscription(Listeners, usize);

impl TestEvents {
    pub(crate) fn publish(&self, event: &CoreEvent) {
        let listeners: Vec<_> = lock(&self.0).values().cloned().collect();
        for listener in listeners {
            listener(event);
        }
    }

    pub(crate) fn listeners(&self) -> usize {
        lock(&self.0).len()
    }
}

impl EventSource for TestEvents {
    fn subscribe(&self, listener: EventListener) -> EventSubscription {
        let mut listeners = lock(&self.0);
        let id = listeners.keys().max().map_or(0, |last| last + 1);
        listeners.insert(id, Arc::new(listener));
        Box::new(Subscription(Arc::clone(&self.0), id))
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        lock(&self.0).remove(&self.1);
    }
}

impl fmt::Debug for TestEvents {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.debug_struct("TestEvents").finish_non_exhaustive()
    }
}

fn lock(listeners: &Listeners) -> std::sync::MutexGuard<'_, HashMap<usize, Arc<EventListener>>> {
    listeners.lock().unwrap_or_else(PoisonError::into_inner)
}
