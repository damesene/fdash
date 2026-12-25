//! Files opened as folders by plugins (archives), and the way from a path to its root.

mod detect;
mod mount_calls;
mod mount_table;
mod plugin_mount_factory;
mod plugin_mount_provider;
mod root_resolver;
mod told_bytes;

pub use detect::{DetectedVfsProviders, detect_vfs_providers, signature_length};
pub use mount_calls::{
    MOUNT_CLOSED_REASON, MountCalls, MountEntryInfo, MountHandle, MountPage, MountSource,
    SOURCE_CHANGED_REASON,
};
pub use mount_table::{MountEntry, MountHolder, MountTable};
pub(crate) use plugin_mount_factory::SourceFile;
pub use plugin_mount_factory::{CloseChangedMount, PluginMountFactory, PluginMountFactoryDeps};
pub use plugin_mount_provider::PluginMountProvider;
pub use root_resolver::{RootResolver, RootResolverOptions};
