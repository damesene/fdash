//! No counterpart: why a WebAssembly plugin has no compiled form (ADR-0042).

use std::time::Duration;

use fdash_application::ports::HOST_UNAVAILABLE;
use fdash_domain::{DomainError, DomainErrorCode};
use tokio::time::Instant;

/// How long nothing is tried again after the machine failed: compiling may have taken minutes.
const PAUSE: Duration = Duration::from_mins(1);

/// Whose fault a failed compile is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(in crate::plugins) enum CompileFailure {
    /// The same component would fail again.
    Component(String),
    /// No memory, no room on the disk, a compiler that does not start or crashes.
    Machine(String),
}

impl CompileFailure {
    /// A failure of the plugin is told as that of one whose entry cannot be loaded. One of the machine must not
    /// count against the plugin.
    pub(super) fn error(&self, plugin_id: &str) -> DomainError {
        let (code, message, reason) = match self {
            Self::Component(why) => (
                DomainErrorCode::PluginError,
                format!("The server entry failed to load: {why}"),
                "loadFailed",
            ),
            Self::Machine(why) => (
                DomainErrorCode::IoError,
                format!("fdash could not compile the plugin: {why}"),
                HOST_UNAVAILABLE,
            ),
        };
        DomainError::new(code, message)
            .with_details([("pluginId", plugin_id.into()), ("reason", reason.into())])
    }
}

/// A failure that is told again instead of compiling again.
#[derive(Debug)]
pub(super) struct Refusal {
    failure: CompileFailure,
    /// `None` for as long as this server runs; another component has another refusal.
    until: Option<Instant>,
}

impl Refusal {
    pub(super) fn new(failure: CompileFailure) -> Self {
        let until = match failure {
            CompileFailure::Component(_) => None,
            CompileFailure::Machine(_) => Some(Instant::now() + PAUSE),
        };
        Self { failure, until }
    }

    pub(super) fn holds(&self) -> bool {
        self.until.is_none_or(|until| Instant::now() < until)
    }

    pub(super) fn error(&self, plugin_id: &str) -> DomainError {
        let when = match self.until {
            None => "until the plugin changes or fdash restarts",
            Some(_) => "within a minute",
        };
        let mut error = self.failure.error(plugin_id);
        error.message.push_str(". It is not tried again ");
        error.message.push_str(when);
        error
    }
}
