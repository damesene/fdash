use crate::types::{ErrorCode, PluginError};

/// An expected failure: `message` is shown to the user.
pub fn failure(code: ErrorCode, message: impl Into<String>) -> PluginError {
    PluginError {
        code,
        message: message.into(),
        details: None,
    }
}
