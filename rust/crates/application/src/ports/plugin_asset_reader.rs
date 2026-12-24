//! Counterpart of `packages/application/src/ports/plugin-asset-reader.ts`.

use std::fmt;

use async_trait::async_trait;
use fdash_domain::DomainError;

use super::ByteSource;

/// A file of a plugin's pages, ready to stream.
pub struct PluginAsset {
    pub size: u64,
    pub mtime_ms: i64,
    pub data: ByteSource,
}

impl fmt::Debug for PluginAsset {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("PluginAsset");
        fields.field("size", &self.size);
        fields
            .field("mtime_ms", &self.mtime_ms)
            .finish_non_exhaustive()
    }
}

/// Reads files of a plugin's web pages (brief 8.7) from the plugin's folder. The use case has
/// already checked that `file` is a relative path inside an allowed folder; the adapter still
/// refuses anything that resolves outside `location` (links included). `NOT_FOUND` when the file is
/// missing or not a regular file.
#[async_trait]
pub trait PluginAssetReader: fmt::Debug + Send + Sync {
    async fn read(&self, location: &str, file: &[String]) -> Result<PluginAsset, DomainError>;
}
