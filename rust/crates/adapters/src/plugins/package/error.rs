//! Why a plugin package could not be taken: a refusal of the package, or an error of the disk.

use std::io;

use fdash_domain::{DomainError, DomainErrorCode};

use crate::system::error_code;

/// Why a package could not be taken.
#[derive(Debug)]
pub enum PackageError {
    /// It is not one fdash takes.
    Refused(DomainError),
    /// The disk failed.
    Io(io::Error),
}

impl PackageError {
    /// What the caller is told; `message` says what the disk failed at.
    pub(super) fn or_failed(self, message: &str) -> DomainError {
        match self {
            Self::Refused(error) => error,
            Self::Io(error) => io_error(message, &error),
        }
    }
}

impl From<io::Error> for PackageError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<DomainError> for PackageError {
    fn from(error: DomainError) -> Self {
        Self::Refused(error)
    }
}

pub(super) fn io_error(message: &str, error: &io::Error) -> DomainError {
    storing_failed(message, error_code(error))
}

/// `reason` is a code: a text of the system may name OS paths.
pub(super) fn storing_failed(message: &str, reason: &str) -> DomainError {
    DomainError::new(DomainErrorCode::IoError, message).with_details([("reason", reason.into())])
}
