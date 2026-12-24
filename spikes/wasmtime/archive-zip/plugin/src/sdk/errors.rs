//! Expected failures.

use crate::fdash::plugin::types::{ErrorCode, PluginError};

pub(crate) fn failure(code: ErrorCode, message: impl Into<String>) -> PluginError {
    PluginError {
        code,
        message: message.into(),
        details: None,
    }
}
