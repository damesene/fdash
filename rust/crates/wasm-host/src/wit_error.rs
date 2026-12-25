//! `plugin-error` of the WIT as a Rust type, for the interface `bytes` alone, which is bound statically
//! (`imports.rs`). Everywhere else errors are converted by the component's own types.

use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};
use wasmtime::component::{ComponentType, Lift, Lower};

#[derive(Debug, ComponentType, Lift, Lower, Clone, Copy)]
#[component(enum)]
#[repr(u8)]
pub(crate) enum WitCode {
    #[component(name = "not-found")]
    NotFound,
    #[component(name = "already-exists")]
    AlreadyExists,
    #[component(name = "not-a-directory")]
    NotADirectory,
    #[component(name = "permission-denied")]
    PermissionDenied,
    #[component(name = "invalid-input")]
    InvalidInput,
    #[component(name = "unsupported")]
    Unsupported,
    #[component(name = "cancelled")]
    Cancelled,
    #[component(name = "timeout")]
    Timeout,
    #[component(name = "io-error")]
    IoError,
    #[component(name = "no-space")]
    NoSpace,
    #[component(name = "busy")]
    Busy,
    #[component(name = "changed")]
    Changed,
    #[component(name = "plugin-error")]
    PluginError,
}

#[derive(Debug, ComponentType, Lift, Lower)]
#[component(record)]
pub(crate) struct WitError {
    code: WitCode,
    message: String,
    /// JSON text.
    details: Option<String>,
}

impl From<PluginError> for WitError {
    fn from(error: PluginError) -> Self {
        let code = match error.code {
            ErrorCode::NotFound => WitCode::NotFound,
            ErrorCode::AlreadyExists => WitCode::AlreadyExists,
            ErrorCode::NotADirectory => WitCode::NotADirectory,
            ErrorCode::PermissionDenied => WitCode::PermissionDenied,
            ErrorCode::InvalidInput => WitCode::InvalidInput,
            ErrorCode::Unsupported => WitCode::Unsupported,
            ErrorCode::Cancelled => WitCode::Cancelled,
            ErrorCode::Timeout => WitCode::Timeout,
            ErrorCode::IoError => WitCode::IoError,
            ErrorCode::NoSpace => WitCode::NoSpace,
            ErrorCode::Busy => WitCode::Busy,
            ErrorCode::Changed => WitCode::Changed,
            ErrorCode::PluginError => WitCode::PluginError,
        };
        Self {
            code,
            message: error.message.to_string_lossy().into_owned(),
            details: error.details.map(|details| details.to_text()),
        }
    }
}
