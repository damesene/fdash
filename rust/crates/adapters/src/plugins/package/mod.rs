//! Installing, upgrading and removing plugin packages.

mod acceptance;
mod component_check;
mod error;
mod manager;
mod pending_area;
mod pending_drop;
mod pending_records;
mod staged_record;
mod staging;
mod zip_extract;

pub use error::PackageError;
pub use manager::{FsPluginPackageManager, FsPluginPackageManagerOptions};
pub use staging::{PLUGIN_PACKAGE_LIMITS, PluginPackageLimits};
pub use zip_extract::{ZipLimits, extract_zip};
