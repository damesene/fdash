//! Counterpart of the errors in `packages/adapters-node/src/plugins/runtime-mapping.ts`.

use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};
use fdash_domain::{DomainError, DomainErrorCode};

/// A core failure as plugin code sees it.
pub fn to_runtime_error(error: &DomainError) -> PluginError {
    let code = match error.code {
        DomainErrorCode::NotFound => ErrorCode::NotFound,
        DomainErrorCode::AlreadyExists => ErrorCode::AlreadyExists,
        DomainErrorCode::NotADirectory => ErrorCode::NotADirectory,
        DomainErrorCode::PermissionDenied | DomainErrorCode::OutsideRoot => {
            ErrorCode::PermissionDenied
        }
        DomainErrorCode::InvalidName | DomainErrorCode::ValidationError => ErrorCode::InvalidInput,
        DomainErrorCode::Unsupported => ErrorCode::Unsupported,
        DomainErrorCode::Cancelled => ErrorCode::Cancelled,
        DomainErrorCode::IoError => ErrorCode::IoError,
        _ => ErrorCode::PluginError,
    };
    PluginError {
        code,
        message: error.message.as_str().into(),
        details: None,
    }
}

/// A failure of plugin code (or of the link to it) as the core reports it.
pub fn from_runtime_error(error: &PluginError, plugin_id: &str) -> DomainError {
    let code = match error.code {
        ErrorCode::Cancelled => DomainErrorCode::Cancelled,
        _ => DomainErrorCode::PluginError,
    };
    DomainError::new(code, error.message.to_string_lossy()).with_details([
        ("pluginId", plugin_id.into()),
        ("reason", error.code.as_str().into()),
    ])
}

/// `message` as the plugin's fault.
pub fn plugin_error(message: impl Into<String>, plugin_id: &str) -> DomainError {
    DomainError::new(DomainErrorCode::PluginError, message)
        .with_details([("pluginId", plugin_id.into())])
}

/// A value the plugin answered that the core cannot accept: the plugin's error.
pub fn invalid_answer(error: &DomainError, plugin_id: &str) -> DomainError {
    let message = format!("The plugin answered an invalid value: {}", error.message);
    plugin_error(message, plugin_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_are_mapped_both_ways() {
        let gone = to_runtime_error(&DomainError::new(DomainErrorCode::NotFound, "gone"));
        assert_eq!(gone.code, ErrorCode::NotFound);
        assert_eq!(gone.message, "gone");
        let full = to_runtime_error(&DomainError::new(DomainErrorCode::NoSpace, "full"));
        assert_eq!(full.code, ErrorCode::PluginError);

        let failure = |code, message: &str| PluginError {
            code,
            message: message.into(),
            details: None,
        };
        let slow = from_runtime_error(&failure(ErrorCode::Timeout, "slow"), "p");
        let expected = DomainError::new(DomainErrorCode::PluginError, "slow")
            .with_details([("pluginId", "p".into()), ("reason", "timeout".into())]);
        assert_eq!(slow, expected);
        let stopped = from_runtime_error(&failure(ErrorCode::Cancelled, "stop"), "p");
        assert_eq!(stopped.code, DomainErrorCode::Cancelled);
    }
}
