//! Port: a new version of an existing file, which takes the place of the old one as its last step (ADR-0049).

use std::fmt;

use fdash_domain::{DomainError, VfsPath};

use super::CancelSignal;

/// What is known of the old file, as it was when it was opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OriginalFile {
    pub size: u64,
    pub mtime_ms: i64,
    /// Its names (hard links), where the filesystem tells.
    pub links: Option<u64>,
    /// Somebody said that it is not to be written.
    pub is_read_only: bool,
    /// This user may write to it. Replacing it needs only the folder, so nothing else would refuse.
    pub may_write: bool,
}

/// The modification time of the new version.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NewTime {
    /// That of the old one, as exactly as it is kept.
    Keep,
    At(i64),
}

/// Something of the old file besides its content that the new version does not have.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum NotCarried {
    Owner,
    Permissions,
    ExtendedAttributes,
    Streams,
    Attributes,
}

impl NotCarried {
    /// For a sentence.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Owner => "the owner",
            Self::Permissions => "the permissions",
            Self::ExtendedAttributes => "extended attributes",
            Self::Streams => "alternate data streams",
            Self::Attributes => "the attributes or the creation time",
        }
    }
}

/// An existing file that is open and held, as far as the filesystem can do that, and the new version that is
/// written beside it. The old file is only read. Until [`FileReplacement::put_in_place`] it stays as it is
/// at its name, whatever fails or ends; dropping this removes an unfinished new version.
pub trait FileReplacement: fmt::Debug + Send {
    fn original(&self) -> OriginalFile;
    /// Reads the old file from `position`; 0 bytes at its end.
    fn read_original(&self, buffer: &mut [u8], position: u64) -> Result<usize, DomainError>;
    /// Makes the empty new version at `partial`, in the folder of the file; `ALREADY_EXISTS` when something
    /// is there, `PERMISSION_DENIED` when it would be open to others than the old file is.
    fn begin(&mut self, partial: &VfsPath) -> Result<(), DomainError>;
    /// Adds to the new version.
    fn write(&mut self, bytes: &[u8]) -> Result<(), DomainError>;
    /// Ends the new version: it takes over everything besides the content from the old file, is on the disk,
    /// and was read back and found to be what was written. Tells what it could not take over.
    fn seal(
        &mut self,
        time: NewTime,
        signal: &CancelSignal,
    ) -> Result<Vec<NotCarried>, DomainError>;
    /// Puts the sealed new version in the place of the old file, if that is still the file that was opened
    /// and nobody changed it or waits to: else `IO_ERROR` with the reason `changed`.
    fn put_in_place(self: Box<Self>) -> Result<(), DomainError>;
}
