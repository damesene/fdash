//! No counterpart: the system calls below `packages/adapters-node/src/vfs`.
//!
//! Everything below a [`Root`] is reached through an open folder, by one name at a time and without
//! following links, so nothing swapped in on disk can lead a call to another place.

mod file;
mod file_time;
mod link_walk;
#[cfg(target_os = "linux")]
mod linux;
mod resolve_error;
mod stats;
#[cfg(windows)]
mod windows;

pub use file::File;
pub use file_time::FileTime;
#[cfg(target_os = "linux")]
pub use linux::{Folder, Root};
pub use resolve_error::ResolveError;
pub use stats::{ItemKind, Stats};
#[cfg(windows)]
pub use windows::{Folder, Root};
