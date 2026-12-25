//! The expected failures of the domain, each with a code, a message and details.

use fdash_json::{Json, JsonObject};

text_enum! {
    /// Every code a [`DomainError`] can carry. The transport maps them to HTTP statuses in one place.
    DomainErrorCode {
        NotFound = "NOT_FOUND",
        AlreadyExists = "ALREADY_EXISTS",
        PermissionDenied = "PERMISSION_DENIED",
        OutsideRoot = "OUTSIDE_ROOT",
        NotADirectory = "NOT_A_DIRECTORY",
        RootReadOnly = "ROOT_READ_ONLY",
        InvalidName = "INVALID_NAME",
        Cycle = "CYCLE",
        NoSpace = "NO_SPACE",
        IoError = "IO_ERROR",
        Cancelled = "CANCELLED",
        Conflict = "CONFLICT",
        InvalidTransition = "INVALID_TRANSITION",
        PluginError = "PLUGIN_ERROR",
        ValidationError = "VALIDATION_ERROR",
        Unsupported = "UNSUPPORTED",
        WorkerCrashed = "WORKER_CRASHED",
        WorkerUnresponsive = "WORKER_UNRESPONSIVE",
        ProtocolError = "PROTOCOL_ERROR",
        PlanExpired = "PLAN_EXPIRED",
        /// An upload job ended because its bytes stopped coming: the browser went away or fdash
        /// restarted (ADR-0029).
        UploadInterrupted = "UPLOAD_INTERRUPTED",
        /// A download job ended because its browser request is gone: fdash restarted, or it was never
        /// fetched (ADR-0033).
        DownloadInterrupted = "DOWNLOAD_INTERRUPTED",
    }
}

/// An expected failure, told apart by its code. Failures of remote providers (an SFTP connection
/// lost, authentication refused) use `IoError` with `details.reason`; a code of its own is added only
/// when the UI must react differently.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
#[error("{message}")]
pub struct DomainError {
    pub code: DomainErrorCode,
    pub message: String,
    /// Free-form context, sent to the browser as is. Never contains file contents, secrets, OS paths
    /// or raw OS error text (which embeds OS paths): adapters translate OS errors into codes and
    /// paths, and put an OS error code such as `EACCES` in `reason` at most.
    pub details: Option<JsonObject>,
}

impl DomainError {
    pub fn new(code: DomainErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            details: None,
        }
    }

    /// The error with `details`; a list of names and values is written `[("name", value.into())]`.
    #[must_use]
    pub fn with_details<'a>(mut self, details: impl IntoIterator<Item = (&'a str, Json)>) -> Self {
        self.details = Some(details.into_iter().collect());
        self
    }

    pub(crate) fn validation(message: impl Into<String>) -> Self {
        Self::new(DomainErrorCode::ValidationError, message)
    }

    pub(crate) fn invalid_name(message: impl Into<String>) -> Self {
        Self::new(DomainErrorCode::InvalidName, message)
    }
}

/// A count for messages and details; none comes near `u32::MAX`.
pub(crate) fn count(length: usize) -> Json {
    u32::try_from(length).unwrap_or(u32::MAX).into()
}
