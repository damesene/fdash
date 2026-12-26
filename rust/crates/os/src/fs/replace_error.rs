//! Why a new version could not take the name of the old file.

use std::io;

/// The error of [`NewVersion::replace`](super::NewVersion::replace).
#[derive(Debug)]
pub struct ReplaceError {
    pub error: io::Error,
    /// The filesystem replaces no file that is open, whoever has it open: letting the old one go may help.
    pub is_for_open_file: bool,
}

impl From<io::Error> for ReplaceError {
    fn from(error: io::Error) -> Self {
        Self {
            error,
            is_for_open_file: false,
        }
    }
}
