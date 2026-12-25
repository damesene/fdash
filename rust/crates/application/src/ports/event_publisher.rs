//! Port: publishes the events of the core.

use std::fmt;

use crate::CoreEvent;

/// Publishes core events. Fire and forget: publishing never fails and never blocks the caller; slow
/// subscribers are the adapter's problem.
pub trait EventPublisher: fmt::Debug + Send + Sync {
    fn publish(&self, event: CoreEvent);
}
