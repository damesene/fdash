//! The answers of changing requests, remembered by idempotency key (ADR-0017).

use std::convert::Infallible;
use std::sync::Arc;

use fdash_application::idempotency::IdempotencyCache;
use fdash_application::ports::Clock;
use fdash_contracts::{EntryDto, IDEMPOTENCY_KEY_PATTERN, Route};
use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};

use super::reply::Answer;

/// How long an idempotency key is remembered: retries of a lost response come within seconds.
const TTL_MS: i64 = 10 * 60 * 1000;
const MAX_KEYS: usize = 10_000;

/// Every outcome of a JSON route is remembered, a refusal as well.
pub(crate) type AnswerCache = IdempotencyCache<Result<Answer, DomainError>, Infallible>;

/// Only a finished upload is remembered (P-7).
pub(crate) type UploadCache = IdempotencyCache<EntryDto, DomainError>;

pub(crate) fn answer_cache(clock: &Arc<dyn Clock>) -> AnswerCache {
    IdempotencyCache::new(Arc::clone(clock), TTL_MS, MAX_KEYS)
}

pub(crate) fn upload_cache(clock: &Arc<dyn Clock>) -> UploadCache {
    IdempotencyCache::new(Arc::clone(clock), TTL_MS, MAX_KEYS)
}

/// The key of a request that has one, or a validation error for a key that is not one.
pub(crate) fn idempotency_key(given: Option<String>) -> Result<Option<String>, DomainError> {
    match given {
        Some(key) if !IDEMPOTENCY_KEY_PATTERN.is_match(&key.as_str().into()) => Err(
            DomainError::new(DomainErrorCode::ValidationError, "Invalid idempotency key"),
        ),
        given => Ok(given),
    }
}

/// Keys are remembered per user and route (B3): one user's key never answers another's request.
pub(crate) fn idempotency_scope(caller: &UserIdentity, route: &Route) -> String {
    format!("{} {} {}", caller.id, route.method.as_str(), route.path)
}
