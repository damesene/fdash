//! Counterpart of `packages/adapters-node/src/plugins/package`.

mod error;
mod manager;
mod pending_area;
mod staged_record;
mod staging;
mod zip_extract;

pub use error::PackageError;
pub use manager::{FsPluginPackageManager, FsPluginPackageManagerOptions};
pub use staging::{PLUGIN_PACKAGE_LIMITS, PluginPackageLimits};
pub use zip_extract::{ZipLimits, extract_zip};
