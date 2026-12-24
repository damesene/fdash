//! Counterpart of `packages/application/src/ports/logger.ts`.

use std::fmt;
use std::sync::Arc;

use fdash_domain::{DomainError, text_enum};
use fdash_json::{Json, JsonObject};

text_enum! {
    LogLevel {
        Debug = "debug",
        Info = "info",
        Warn = "warn",
        Error = "error",
    }
}

/// Structured logger. Use `jobId` and `pluginId` fields where they apply. Never put file contents or
/// secrets into a message or a field.
///
/// Written `logger.warn("Text", [("jobId", id.as_str().into())])`.
pub trait Logger: fmt::Debug + Send + Sync {
    fn log(&self, level: LogLevel, message: &str, fields: JsonObject);

    /// A logger that adds `fields` to every entry.
    fn child(&self, fields: JsonObject) -> Arc<dyn Logger>;
}

impl dyn Logger {
    pub fn debug<'a>(&self, message: &str, fields: impl IntoIterator<Item = (&'a str, Json)>) {
        self.log(LogLevel::Debug, message, fields.into_iter().collect());
    }

    pub fn info<'a>(&self, message: &str, fields: impl IntoIterator<Item = (&'a str, Json)>) {
        self.log(LogLevel::Info, message, fields.into_iter().collect());
    }

    pub fn warn<'a>(&self, message: &str, fields: impl IntoIterator<Item = (&'a str, Json)>) {
        self.log(LogLevel::Warn, message, fields.into_iter().collect());
    }

    pub fn error<'a>(&self, message: &str, fields: impl IntoIterator<Item = (&'a str, Json)>) {
        self.log(LogLevel::Error, message, fields.into_iter().collect());
    }
}

/// An error as the value of a field, as Node logs it.
pub fn error_field(error: &DomainError) -> Json {
    let code = ("code", error.code.as_str().into());
    let message = ("message", error.message.as_str().into());
    let details = error.details.clone();
    let details = details.map(|details| ("details", Json::Object(details)));
    Json::Object([code, message].into_iter().chain(details).collect())
}
