//! Files through open folders on Linux.

mod folder;
mod held_file;
mod new_version;
mod root;

pub use folder::Folder;
pub(super) use folder::{close, set_mode, stats_of_open};
pub use held_file::HeldFile;
pub use new_version::NewVersion;
pub use root::Root;
