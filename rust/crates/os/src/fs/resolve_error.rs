//! No counterpart: why a path below a root leads nowhere.

use std::io;

/// Why a path could not be followed from its root.
#[derive(Debug)]
pub enum ResolveError {
    /// It leaves the root. Says nothing about what exists there.
    Outside,
    Io(io::Error),
}

impl From<io::Error> for ResolveError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}
