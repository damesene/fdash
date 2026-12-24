//! Counterpart of the errors in `packages/adapters-node/src/plugins/runtime-mapping.ts`.

use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};
use fdash_domain::{DomainError, DomainErrorCode};

/// A core failure as plugin code sees it.
pub(crate) fn to_runtime_error(error: &DomainError) -> PluginError {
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

/// `message` as the plugin's fault.
pub(crate) fn plugin_error(message: impl Into<String>, plugin_id: &str) -> DomainError {
    DomainError::new(DomainErrorCode::PluginError, message)
        .with_details([("pluginId", plugin_id.into())])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_of_the_core_are_mapped() {
        let gone = to_runtime_error(&DomainError::new(DomainErrorCode::NotFound, "gone"));
        assert_eq!(gone.code, ErrorCode::NotFound);
        assert_eq!(gone.message, "gone");
        let full = to_runtime_error(&DomainError::new(DomainErrorCode::NoSpace, "full"));
        assert_eq!(full.code, ErrorCode::PluginError);
    }
}
