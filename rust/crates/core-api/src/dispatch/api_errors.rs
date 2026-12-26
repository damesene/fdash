//! Turns domain errors into the error bodies of the contracts, the same for every transport.

use std::sync::Arc;

use fdash_application::ports::Logger;
use fdash_contracts::{ApiError, Issue, Route};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::Json;

use crate::mapping::{OsPaths, to_api_error};

/// Turns domain errors into the error bodies of the contracts, the same for every transport: OS paths
/// redacted, refused requests logged.
#[derive(Debug, Clone)]
pub(crate) struct ApiErrors {
    pub(crate) logger: Arc<dyn Logger>,
    pub(crate) os_paths: OsPaths,
}

impl ApiErrors {
    pub(crate) fn body(&self, error: &DomainError) -> ApiError {
        if error.code == DomainErrorCode::PermissionDenied {
            let details = error.details.clone().unwrap_or_default();
            let reason = ("reason", error.message.as_str().into());
            let fields = [reason, ("details", Json::Object(details))];
            self.logger.warn("Request rejected", fields);
        }
        to_api_error(error, &self.os_paths)
    }

    /// A response that does not fit its contract is a bug: logged, and answered as `PROTOCOL_ERROR`.
    pub(crate) fn mismatch(&self, route: &Route, issues: &[Issue]) -> DomainError {
        let fields = [("route", route.path.into()), ("issues", messages(issues))];
        self.logger
            .error("Response does not match its contract", fields);
        DomainError::new(
            DomainErrorCode::ProtocolError,
            "Internal response validation failed",
        )
    }
}

/// The messages of issues, for the log.
pub(crate) fn messages(issues: &[Issue]) -> Json {
    let messages = issues.iter().map(|issue| issue.message.as_str().into());
    Json::List(messages.collect())
}
