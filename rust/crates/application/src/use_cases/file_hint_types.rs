//! Counterpart of the types in `packages/application/src/use-cases/file-hints.ts`.

use fdash_domain::{DomainErrorCode, PixelSize, VfsPath};

use crate::ports::Placeholder;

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

/// Why there is no hint for an item.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileHintError {
    /// The item could not be stated (gone, for example).
    Unreadable(DomainErrorCode),
    NotAFile,
}

impl FileHintError {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Unreadable(code) => code.as_str(),
            Self::NotAFile => "NOT_A_FILE",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FileHint {
    /// Asked with `probe`.
    pub content_type: Option<ProbedType>,
    pub rendition: Option<RenditionHint>,
    /// There is nothing to tell about the item.
    pub error: Option<FileHintError>,
}
