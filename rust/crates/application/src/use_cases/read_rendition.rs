//! Counterpart of `packages/application/src/use-cases/read-rendition.ts`.

use std::fmt;
use std::sync::Arc;

use fdash_domain::DomainError;

use super::UseCaseDeps;
use super::not_ported::not_ported;
use crate::ports::{ByteSource, CancelSignal, RenditionInfo};
use crate::renditions::RenditionRenderer;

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
/// turn). A remembered failure answers `UNSUPPORTED` without asking the plugin again.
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
        let inputs = (&self.deps, &self.renditions, token, gone);
        not_ported("ReadRendition", inputs).await
    }
}
