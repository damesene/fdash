//! No counterpart: the drives of the machine as roots, in the desktop app (ADR-0044).

use std::fmt;
use std::path::{Path, PathBuf};

use async_trait::async_trait;
use fdash_domain::RootId;

/// Where the machine may have a drive, whether or not one is there now. The id never changes, because it
/// is part of stored paths.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DrivePlace {
    pub id: RootId,
    pub os_path: PathBuf,
    /// How the system calls the place (`C:`).
    pub label: String,
}

/// A drive that is there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Drive {
    pub id: RootId,
    pub volume: Volume,
}

/// What is known about the file system on a drive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Volume {
    /// Tells it from the one that comes to the same place after it, where the system has such a number.
    pub disk: Option<u64>,
    /// The name its owner gave it.
    pub name: Option<String>,
    pub writable: bool,
    /// Whether it can hold symbolic links.
    pub stores_links: bool,
}

impl Default for Volume {
    /// What most are, for a drive that has not said it.
    fn default() -> Self {
        Self {
            disk: None,
            name: None,
            writable: true,
            stores_links: true,
        }
    }
}

/// The drives of the machine.
#[async_trait]
pub trait Drives: fmt::Debug + Send + Sync {
    /// Every place for a drive, in the order they are shown. Always the same.
    fn places(&self) -> Vec<DrivePlace>;

    /// The drives there are now. One without a medium is left out. One that does not answer holds up
    /// nobody for long: it is told with what was known before.
    async fn present(&self) -> Vec<Drive>;

    /// The number of the disk that is in the drive at `os_path`; none when that is no drive, or it
    /// does not answer in time. Never what was known before: the disk may have been changed since.
    async fn disk(&self, os_path: &Path) -> Option<u64>;
}
