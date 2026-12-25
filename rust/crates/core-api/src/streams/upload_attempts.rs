//! Runs an upload once per idempotency key, and again when the request it waited for failed.

use fdash_domain::{DomainError, DomainErrorCode};

/// Attempts before a request that keeps meeting other requests' failures gives up.
const MAX_UPLOAD_ATTEMPTS: usize = 3;

/// How one run through the idempotency cache ended.
#[derive(Debug, PartialEq)]
pub(super) enum Attempt<T> {
    /// A remembered success (its own or an earlier request's), or a key that cannot be used.
    Done(Result<T, DomainError>),
    /// An upload failed: this request's own (`ran`, its body was consumed) or an earlier one's.
    Failed { error: DomainError, ran: bool },
}

/// Runs `attempt` until this request has an outcome: a remembered success or a failure of its own. A
/// request that waited for an earlier one with the same key and saw it fail tries again with its own body.
pub(super) async fn run_remembered<T, F>(mut attempt: impl FnMut() -> F) -> Result<T, DomainError>
where
    F: Future<Output = Attempt<T>>,
{
    let message = "The upload was retried too often at the same time";
    let mut failure = DomainError::new(DomainErrorCode::Conflict, message);
    for _ in 0..MAX_UPLOAD_ATTEMPTS {
        match attempt().await {
            Attempt::Done(outcome) => return outcome,
            Attempt::Failed { error, ran: true } => return Err(error),
            Attempt::Failed { error, ran: false } => failure = error,
        }
    }
    Err(failure)
}

/// Uploads under one idempotency key (R-B4).
#[cfg(test)]
mod tests {
    use std::future::ready;

    use fdash_application::testing::run;
    use fdash_domain::{DomainError, DomainErrorCode};

    use super::{Attempt, MAX_UPLOAD_ATTEMPTS, run_remembered};

    fn no_space(reason: &str) -> DomainError {
        DomainError::new(DomainErrorCode::NoSpace, reason)
    }

    #[test]
    fn gives_up_with_the_last_failure_when_every_attempt_meets_another_requests_failure() {
        let failures = ["first", "second", "third"];
        let mut attempts = 0;
        let outcome = run(run_remembered::<(), _>(|| {
            let error = no_space(failures[attempts]);
            attempts += 1;
            ready(Attempt::Failed { error, ran: false })
        }));
        assert_eq!(attempts, MAX_UPLOAD_ATTEMPTS);
        assert_eq!(outcome, Err(no_space("third")));
    }

    #[test]
    fn answers_its_own_failure_at_once_without_another_attempt() {
        let mut attempts = 0;
        let outcome = run(run_remembered::<(), _>(|| {
            attempts += 1;
            let error = no_space("mine");
            ready(Attempt::Failed { error, ran: true })
        }));
        assert_eq!(attempts, 1);
        assert_eq!(outcome, Err(no_space("mine")));
    }

    #[test]
    fn tries_again_after_other_requests_failures_and_takes_its_own_success() {
        let mut attempts = 0;
        let outcome = run(run_remembered(|| {
            attempts += 1;
            ready(if attempts < MAX_UPLOAD_ATTEMPTS {
                let error = no_space("other");
                Attempt::Failed { error, ran: false }
            } else {
                Attempt::Done(Ok("x.txt"))
            })
        }));
        assert_eq!(outcome, Ok("x.txt"));
    }
}
