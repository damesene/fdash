//! Counterpart of `packages/application/src/ports/rendition-cache.ts`.

use std::collections::HashMap;
use std::fmt;

use async_trait::async_trait;
use bytes::Bytes;
use fdash_domain::{DomainError, PixelSize, RenditionFormat};
use fdash_json::WireText;

use super::ByteSource;

/// A placeholder a plugin computed from the small image (`thumbhash`, base64).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Placeholder {
    pub format: WireText,
    pub value: WireText,
}

/// What a rendition is, without its bytes (ADR-0034).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenditionInfo {
    pub format: RenditionFormat,
    pub size: PixelSize,
    /// The source image's own size, when the plugin reported it: viewers zoom by it and load the
    /// original only when it is larger than the rendition (ADR-0034, viewer use).
    pub source_size: Option<PixelSize>,
    pub placeholder: Option<Placeholder>,
}

/// A cached entry: a rendition with its size in bytes, or a remembered failure.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CachedRendition {
    Ready { info: RenditionInfo, bytes: u64 },
    Failed { reason: String },
}

/// The core's cache of renditions (ADR-0034): bytes on disk under the configuration folder
/// (`<config>/cache/renditions`), never in the user's folders, with a size limit and
/// least-recently-used eviction, and placeholders and failures in an index beside them. Keys are
/// opaque texts the application builds from the file's identity (path, size, modification time),
/// the plugin and its version, the size bucket and the format, so a changed file or plugin simply
/// gets new entries; old ones age out.
///
/// Promises:
/// - Only the server process opens it (one writer, principle 5).
/// - `store` keeps the total of rendition bytes at or below the limit, evicting the entries used
///   longest ago; an entry larger than the limit is not stored.
/// - A failure the cache itself has (a full disk) never fails a caller: `store` reports it and the
///   rendition is still served; `lookup` answers what it can read.
#[async_trait]
pub trait RenditionCache: fmt::Debug + Send + Sync {
    /// Entries for these keys, the ones it has; does not count as a use.
    async fn lookup(&self, keys: &[String]) -> HashMap<String, CachedRendition>;

    /// The bytes of a ready entry, marking it used; `NOT_FOUND` when it is not (any more) cached.
    async fn read(&self, key: &str) -> Result<(RenditionInfo, ByteSource), DomainError>;

    async fn store(&self, key: &str, info: &RenditionInfo, bytes: Bytes)
    -> Result<(), DomainError>;

    /// Remembers that the plugin could not make this rendition (ADR-0034, failures are cached).
    async fn store_failure(&self, key: &str, reason: &str);
}
