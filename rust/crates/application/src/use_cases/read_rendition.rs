//! Counterpart of `packages/application/src/use-cases/read-rendition.ts`.

use std::fmt;
use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode, EntryKind};

use super::UseCaseDeps;
use super::plugin_pages::identity_of;
use crate::ports::{ByteSource, CachedRendition, CancelSignal, RenditionInfo, byte_source};
use crate::renditions::{
    RenditionRenderer, RenditionRequest, RenditionSource, read_rendition_token, rendition_key,
};

/// A rendition to send: what it is, its bytes and how long a browser may keep it.
pub struct RenditionContent {
    pub info: RenditionInfo,
    pub bytes: ByteSource,
    /// Until the token expires.
    pub max_age_seconds: u32,
}

impl fmt::Debug for RenditionContent {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("RenditionContent");
        fields.field("info", &self.info);
        fields.field("max_age_seconds", &self.max_age_seconds);
        fields.finish_non_exhaustive()
    }
}

/// The rendition a hint's token names (ADR-0034): read as the token's user (access checked again), only
/// while the token has not expired (at most a day, `PERMISSION_DENIED` after), the file has the size and
/// modification time the token was made for and the plugin is still enabled in the same version; from the
/// cache, or made now by the plugin (one at a time per plugin, dropped when `gone` is cancelled before its
/// turn). A remembered failure, or a file that ended the plugin's process before, answers `UNSUPPORTED`
/// without asking the plugin again.
#[derive(Debug, Clone)]
pub struct ReadRendition {
    deps: Arc<UseCaseDeps>,
    renditions: Arc<RenditionRenderer>,
}

impl ReadRendition {
    pub(super) fn new(deps: &Arc<UseCaseDeps>, renditions: &Arc<RenditionRenderer>) -> Self {
        Self {
            deps: Arc::clone(deps),
            renditions: Arc::clone(renditions),
        }
    }

    pub async fn execute(
        &self,
        token: &str,
        gone: Option<CancelSignal>,
    ) -> Result<RenditionContent, DomainError> {
        let deps = &self.deps;
        let not_valid =
            |code| DomainError::new(code, "This rendition link is not valid (any more)");
        let now = deps.clock.now();
        let (token, expires_at) = read_rendition_token(&*deps.url_signer, token, now)
            .ok_or_else(|| not_valid(DomainErrorCode::PermissionDenied))?;
        let identity = identity_of(token.user_id);
        let source = deps.readable_provider(&identity, &token.path).await?;
        let entry = source.stat(&token.path).await?;
        let is_same_file = entry.kind == EntryKind::File
            && entry.size.unwrap_or(0) == token.size
            && entry.mtime_ms == token.mtime_ms;
        let plugin = deps.plugins.get(&token.provider.plugin_id).await;
        let is_same_plugin = plugin.is_ok_and(|view| {
            view.plugin.is_active() && view.plugin.version == token.provider.version
        });
        let name = entry.path.name().filter(|_| is_same_file && is_same_plugin);
        let name = name.ok_or_else(|| not_valid(DomainErrorCode::NotFound))?;
        let request = RenditionRequest {
            source: RenditionSource {
                name: name.clone(),
                path: token.path,
                size: token.size,
                mtime_ms: token.mtime_ms,
            },
            provider: token.provider,
            edge: token.edge,
        };
        let max_age_seconds = u32::try_from((expires_at - now) / 1000).unwrap_or(0);
        let cache = &deps.rendition_cache;
        let key = rendition_key(&request);
        match cache.lookup(std::slice::from_ref(&key)).await.remove(&key) {
            Some(CachedRendition::Failed { reason }) => {
                let message = "fdash could not make a smaller image of this file";
                return Err(DomainError::new(DomainErrorCode::Unsupported, message)
                    .with_details([("reason", reason.into())]));
            }
            Some(CachedRendition::Ready { .. }) => {
                // It may have been evicted since; then it is made again.
                if let Ok((info, bytes)) = cache.read(&key).await {
                    return Ok(RenditionContent {
                        info,
                        bytes,
                        max_age_seconds,
                    });
                }
            }
            None => {}
        }
        let renditions = &self.renditions;
        let (info, bytes) = renditions.render(&identity, request, source, gone).await?;
        Ok(RenditionContent {
            info,
            bytes: byte_source(bytes),
            max_age_seconds,
        })
    }
}
