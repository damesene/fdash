//! `plugin-error` of the WIT, for the one interface that is bound statically (`imports.rs`).

use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};
use wasmtime::Result;
use wasmtime::component::{ComponentType, Lift, Lower};

#[derive(ComponentType, Lift, Lower, Clone, Copy)]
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
    #[component(name = "plugin-error")]
    PluginError,
}

#[derive(ComponentType, Lift, Lower)]
#[component(record)]
pub(crate) struct WitError {
    code: WitCode,
    message: String,
    details: Option<String>,
}

pub(crate) fn wit_error(error: PluginError) -> WitError {
    let code = match error.code {
        ErrorCode::InvalidInput => WitCode::InvalidInput,
        ErrorCode::Cancelled => WitCode::Cancelled,
        ErrorCode::NotFound => WitCode::NotFound,
        ErrorCode::AlreadyExists => WitCode::AlreadyExists,
        ErrorCode::NotADirectory => WitCode::NotADirectory,
        ErrorCode::PermissionDenied => WitCode::PermissionDenied,
        ErrorCode::Unsupported => WitCode::Unsupported,
        ErrorCode::Timeout => WitCode::Timeout,
        ErrorCode::IoError => WitCode::IoError,
        ErrorCode::PluginError => WitCode::PluginError,
    };
    WitError {
        code,
        message: error.message.to_string_lossy().into_owned(),
        details: None,
    }
}

pub(crate) type Outcome<T> = Result<(std::result::Result<T, WitError>,)>;
