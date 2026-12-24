//! Counterpart of `packages/adapters-node/src/vfs`. Written by package A.

mod file_call_watch;
mod pooled_vfs;

pub use file_call_watch::FileCallWatch;
pub(crate) use pooled_vfs::PooledVfs;
