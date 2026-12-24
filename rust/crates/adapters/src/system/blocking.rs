//! No counterpart: Node's file calls are asynchronous by themselves.

use std::panic::resume_unwind;

use fdash_domain::{DomainError, DomainErrorCode};

/// Runs `work`, which waits for files, on a thread for such work. It runs to its end even when the
/// caller goes away, so a change is never left half done. A panic goes on in the caller.
pub(crate) async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, DomainError> + Send + 'static,
) -> Result<T, DomainError> {
    match tokio::task::spawn_blocking(work).await {
        Ok(result) => result,
        Err(error) if error.is_panic() => resume_unwind(error.into_panic()),
        Err(_) => Err(DomainError::new(
            DomainErrorCode::Cancelled,
            "fdash is shutting down",
        )),
    }
}
