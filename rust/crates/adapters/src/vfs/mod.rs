//! Counterpart of `packages/adapters-node/src/vfs`.

mod awake_disk;
mod file_call_watch;
mod fs_error;
mod item_identity;
mod local_root_registry;
mod local_roots;
mod local_vfs;
mod platform_names;
mod pooled_vfs;
mod probes;
mod remove_tree;
mod watched_root;

pub use file_call_watch::FileCallWatch;
pub use local_root_registry::LocalRootRegistry;
pub use local_roots::{LocalRoot, LocalRoots};
pub use local_vfs::{LocalVfs, LocalVfsOptions};
pub(crate) use pooled_vfs::PooledVfs;
