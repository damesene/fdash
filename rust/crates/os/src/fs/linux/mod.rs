//! No counterpart: files through open folders on Linux.

mod folder;
mod root;

pub use folder::Folder;
pub(super) use folder::{close, set_mode, stats_of_open};
pub use root::Root;
