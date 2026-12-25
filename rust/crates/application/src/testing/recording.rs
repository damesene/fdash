//! Lists of what a fake was asked, and the event publisher and logger that keep them.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_json::JsonObject;

use crate::CoreEvent;
use crate::ports::{EventPublisher, LogLevel, Logger};

/// The value in `mutex`, also after a test thread panicked while it held it.
pub(super) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What a fake was asked, in order. Copies share the list.
#[derive(Debug)]
pub struct Recording<T>(Arc<Mutex<Vec<T>>>);

impl<T> Recording<T> {
    pub fn push(&self, value: T) {
        lock(&self.0).push(value);
    }

    pub fn len(&self) -> usize {
        lock(&self.0).len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Everything so far, which is forgotten.
    pub fn take(&self) -> Vec<T> {
        std::mem::take(&mut lock(&self.0))
    }
}

impl<T: Clone> Recording<T> {
    pub fn all(&self) -> Vec<T> {
        lock(&self.0).clone()
    }
}

impl<T> Default for Recording<T> {
    fn default() -> Self {
        Self(Arc::default())
    }
}

impl<T> Clone for Recording<T> {
    fn clone(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

#[derive(Debug, Default)]
pub struct RecordingEventPublisher {
    pub events: Recording<CoreEvent>,
}

impl EventPublisher for RecordingEventPublisher {
    fn publish(&self, event: CoreEvent) {
        self.events.push(event);
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct LogRecord {
    pub level: LogLevel,
    pub message: String,
    pub fields: JsonObject,
}

/// Keeps every entry in memory so tests can assert on logging. Children share the same records.
#[derive(Debug, Default)]
pub struct RecordingLogger {
    pub records: Recording<LogRecord>,
    bound: JsonObject,
}

impl RecordingLogger {
    fn with_bound(&self, fields: JsonObject) -> JsonObject {
        self.bound.clone().into_iter().chain(fields).collect()
    }
}

impl Logger for RecordingLogger {
    fn log(&self, level: LogLevel, message: &str, fields: JsonObject) {
        self.records.push(LogRecord {
            level,
            message: message.to_owned(),
            fields: self.with_bound(fields),
        });
    }

    fn child(&self, fields: JsonObject) -> Arc<dyn Logger> {
        Arc::new(Self {
            records: self.records.clone(),
            bound: self.with_bound(fields),
        })
    }
}
