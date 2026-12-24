//! No counterpart: the bodies of use cases that are still to be ported (rust-plan.md, section 9). The
//! test `not_ported` lists them; this file goes away with the last one.

use std::future::{Ready, ready};

use fdash_domain::{DomainError, DomainErrorCode};

/// Stands in for a body. `inputs` takes what the body will use, so that the signature is the final one
/// and D can write its handlers against it.
pub(crate) fn not_ported<T, I>(name: &'static str, inputs: I) -> Ready<Result<T, DomainError>> {
    drop(inputs);
    let message = format!("{name} is not ported yet");
    ready(Err(DomainError::new(DomainErrorCode::Unsupported, message)))
}
