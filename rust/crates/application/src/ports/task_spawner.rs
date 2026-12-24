//! No counterpart: a promise nobody waits for (`void run()`) runs by itself in JavaScript, a future
//! does not.

use std::fmt;

use futures_util::future::BoxFuture;

/// Starts work in the background that nobody waits for (ADR-0040): the application knows no async
/// runtime. A task that panics is logged by the adapter and ends alone.
pub trait TaskSpawner: fmt::Debug + Send + Sync {
    fn spawn(&self, task: BoxFuture<'static, ()>);
}
