//! Counterpart of `packages/job-runtime/src/incompatible-protocol.ts`.

use fdash_contracts::{
    Json, WORKER_PROTOCOL_VERSION, WorkerToSupervisorResult, announced_worker_protocol_version,
    incompatible_worker_protocol_details,
};
use fdash_domain::{DomainError, DomainErrorCode};

use super::results::failed;

/// The result a worker answers a server of another protocol version with, so the job says why (G19).
/// `None` for a server of this version and for every message but the first.
pub(super) fn incompatible_protocol_result(message: &Json) -> Option<WorkerToSupervisorResult> {
    let server = announced_worker_protocol_version(message, "start")?;
    let worker = Json::from(u32::try_from(WORKER_PROTOCOL_VERSION).unwrap_or_default());
    if worker == *server {
        return None;
    }
    let message = "Incompatible worker protocol";
    Some(failed(&DomainError {
        details: Some(incompatible_worker_protocol_details(
            Some(&worker),
            Some(server),
        )),
        ..DomainError::new(DomainErrorCode::Unsupported, message)
    }))
}
