//! The files of the local filesystem.

mod awake_disk;
#[cfg(feature = "disk-faults")]
mod call_stop;
#[cfg(feature = "disk-faults")]
mod disk_faults;
mod file_call_watch;
mod file_threads;
mod fs_error;
mod item_identity;
mod local_root_registry;
mod local_roots;
mod local_vfs;
mod platform_names;
mod pooled_listing;
mod pooled_vfs;
mod probes;
mod remove_tree;
#[cfg(feature = "disk-faults")]
mod rename_stop;
mod system_drives;
mod watched_root;

#[cfg(feature = "disk-faults")]
pub use disk_faults::DiskFaults;
pub use file_call_watch::FileCallWatch;
pub use local_root_registry::LocalRootRegistry;
pub use local_roots::{LocalRoot, LocalRoots};
pub use local_vfs::{LocalVfs, LocalVfsOptions};
pub(crate) use pooled_vfs::PooledVfs;
pub use system_drives::SystemDrives;
