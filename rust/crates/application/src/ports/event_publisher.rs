//! Counterpart of `packages/application/src/ports/event-publisher.ts`.

use std::fmt;

use crate::CoreEvent;

/// Publishes core events. Fire and forget: publishing never fails and never blocks the caller; slow
/// subscribers are the adapter's problem.
pub trait EventPublisher: fmt::Debug + Send + Sync {
    fn publish(&self, event: CoreEvent);
}
