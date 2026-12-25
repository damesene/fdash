//! The event bus for the core API. The bus is the adapter of a port of the application and of one of the core
//! API, which do not know each other.

use std::sync::Arc;

use fdash_adapters::system::InProcessEventBus;
use fdash_core_api::{EventListener, EventSource, EventSubscription};

/// The core API reads the events of the bus.
#[derive(Debug)]
pub(super) struct EventsOf(pub(super) Arc<InProcessEventBus>);

impl EventSource for EventsOf {
    fn subscribe(&self, listener: EventListener) -> EventSubscription {
        Box::new(self.0.subscribe(listener))
    }
}
