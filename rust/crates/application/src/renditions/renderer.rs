//! Counterpart of `packages/application/src/renditions/rendition-renderer.ts`.

use std::sync::Arc;

use bytes::Bytes;
use fdash_domain::{DomainError, EntryName, UserIdentity, VfsPath};

use super::RenditionProvider;
use crate::ports::{CancelSignal, RenditionInfo, VfsProvider};
use crate::use_cases::{UseCaseDeps, not_ported};

/// A file as a rendition is made of it: its identity is part of the cache key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenditionSource {
    pub path: VfsPath,
    pub name: EntryName,
    pub size: u64,
    pub mtime_ms: i64,
}

/// One rendition to make: the file, its provider and the size bucket.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenditionRequest {
    pub source: RenditionSource,
    pub provider: RenditionProvider,
    pub edge: u32,
}

/// Makes renditions with their plugins (ADR-0034): one render at a time per plugin (a WebAssembly codec
/// holds a whole image in memory), requests for the same key share one render, a request whose caller
/// went away before its turn is dropped, results and expected failures are cached, and the plugin's host
/// is restarted after any failed render so a wedged or bloated codec never serves the next one.
#[derive(Debug, Clone)]
pub struct RenditionRenderer {
    deps: Arc<UseCaseDeps>,
}

impl RenditionRenderer {
    pub(crate) fn new(deps: &Arc<UseCaseDeps>) -> Self {
        let deps = Arc::clone(deps);
        Self { deps }
    }

    /// The rendition's bytes, made now. `gone` is asked when its turn comes: a cancelled request is
    /// dropped with `CANCELLED` (the image left the screen).
    pub async fn render(
        &self,
        identity: &UserIdentity,
        request: RenditionRequest,
        source: Arc<dyn VfsProvider>,
        gone: Option<CancelSignal>,
    ) -> Result<(RenditionInfo, Bytes), DomainError> {
        let inputs = (&self.deps, identity, request, source, gone);
        not_ported("RenditionRenderer", inputs).await
    }
}
