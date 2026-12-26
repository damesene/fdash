//! The system calls on files.
//!
//! Everything below a [`Root`] is reached through an open folder, by one name at a time and without
//! following links, so nothing swapped in on disk can lead a call to another place.

mod file;
mod file_time;
mod item_looks;
mod link_walk;
#[cfg(target_os = "linux")]
mod linux;
mod not_carried;
mod replace_error;
mod resolve_error;
mod stats;
#[cfg(windows)]
mod windows;

pub use file::File;
pub use file_time::FileTime;
pub use item_looks::ItemLooks;
#[cfg(target_os = "linux")]
pub use linux::{Folder, HeldFile, NewVersion, Root};
pub use not_carried::NotCarried;
pub use replace_error::ReplaceError;
pub use resolve_error::ResolveError;
pub use stats::{ItemKind, ItemLook, Stats};
#[cfg(windows)]
pub use windows::{Folder, HeldFile, NewVersion, Root, Volume, drive_letters, volume_at};
