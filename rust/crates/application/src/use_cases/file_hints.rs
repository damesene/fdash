//! Counterpart of `packages/application/src/use-cases/file-hints.ts`.

use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode, PixelSize, UserIdentity, VfsPath};

use super::UseCaseDeps;
use super::not_ported::not_ported;
use crate::ports::Placeholder;
use crate::renditions::RenditionRenderer;

/// The most items one request asks about (the contract's `MAX_FILE_HINTS`; a test of core-api keeps
/// them equal).
pub const MAX_FILE_HINTS: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "what the client asks for, each on its own"
)]
pub struct FileHintRequest {
    pub path: VfsPath,
    pub probe: bool,
    /// With `probe`: when no type declaring the extension matches, also try the other types' magic
    /// rules, so a wrong extension is found (opening a file, Info).
    pub any_type: bool,
    pub rendition: bool,
    /// With `rendition`: when the cache knows no placeholder of the file, make its smallest rendition
    /// now, so the answer carries the placeholder and the source's pixel size (a viewer opening a file,
    /// whether or not a list showed thumbnails). At most one item per request.
    pub facts: bool,
}

/// What the rendition cache tells of a file at any size: a placeholder and the source image's pixel
/// size (ADR-0034, viewer use).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RenditionFacts {
    pub placeholder: Option<Placeholder>,
    pub pixel_size: Option<PixelSize>,
}

/// A rendition that can be read with `token`, `edge` pixels large.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenditionLink {
    pub token: String,
    pub edge: u32,
    pub facts: RenditionFacts,
}

/// A rendition's state at the asked size.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RenditionHint {
    /// In the cache.
    Ready(RenditionLink),
    /// Made when the token is read.
    Available(RenditionLink),
    Failed {
        edge: u32,
    },
    None,
}

/// The matched file type of a probed file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProbedType {
    Known(String),
    Unknown,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FileHint {
    /// Asked with `probe`.
    pub content_type: Option<ProbedType>,
    pub rendition: Option<RenditionHint>,
    /// The item could not be stated (gone, not a file).
    pub error: Option<DomainErrorCode>,
}

/// Hints for the rows a list shows (ADR-0034): the content probe for files whose extension is missing or
/// ambiguous (at most the first 8 KiB, rules of the enabled plugins' file types, evaluated by the core;
/// answers cached by file identity and plugin set), and per file the rendition's state at the size bucket
/// for `edge`, its token and its cached placeholder. Plugin code runs only for the one item that asks
/// `facts`: its smallest rendition is made when no placeholder is cached. Every other rendition is made
/// when its token is read. Each path is read-checked; a path the caller may not read fails the request, a
/// file that is gone only its item.
#[derive(Debug, Clone)]
pub struct GetFileHints {
    deps: Arc<UseCaseDeps>,
    renditions: Arc<RenditionRenderer>,
}

impl GetFileHints {
    pub(super) fn new(deps: &Arc<UseCaseDeps>, renditions: &Arc<RenditionRenderer>) -> Self {
        Self {
            deps: Arc::clone(deps),
            renditions: Arc::clone(renditions),
        }
    }

    pub async fn execute(
        &self,
        identity: &UserIdentity,
        items: &[FileHintRequest],
        edge: f64,
    ) -> Result<Vec<FileHint>, DomainError> {
        let inputs = (&self.deps, &self.renditions, identity, items, edge);
        not_ported("GetFileHints", inputs).await
    }
}
