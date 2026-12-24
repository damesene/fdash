//! Counterpart of `packages/application/src/mounts/`.

mod detect;
mod mount_calls;
mod mount_table;
mod root_resolver;

pub use detect::{DetectedVfsProviders, detect_vfs_providers, signature_length};
pub use mount_calls::{
    MOUNT_CLOSED_REASON, MountCalls, MountEntryInfo, MountHandle, MountPage, MountSource,
    SOURCE_CHANGED_REASON,
};
pub use mount_table::{MountEntry, MountHolder, MountTable};
pub use root_resolver::{RootResolver, RootResolverOptions};
