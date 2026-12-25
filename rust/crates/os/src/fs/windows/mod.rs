//! No counterpart: files through open folders on Windows.

mod folder;
mod listing;
mod native;
mod root;
mod stats;
mod volume;

pub use folder::Folder;
pub(super) use folder::close;
pub use root::Root;
pub(super) use stats::stats_of_open;
pub use volume::{Volume, drive_letters, volume_at};
