//! The index of a plugin repository as it was read and checked.

use fdash_json::WireText;

/// What a repository offers. Broken entries are left out and named in `skipped`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PluginIndex {
    pub(crate) name: WireText,
    pub(crate) homepage: Option<WireText>,
    pub(crate) plugins: Vec<IndexedPlugin>,
    pub(crate) skipped: Vec<WireText>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct IndexedPlugin {
    pub(crate) id: String,
    pub(crate) name: WireText,
    pub(crate) description: Option<WireText>,
    /// The newest first, each version once.
    pub(crate) versions: Vec<IndexVersion>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum IndexVersion {
    /// Never offered; whoever has it sees the reason.
    Withdrawn {
        version: String,
        reason: WireText,
    },
    Offered(OfferedVersion),
}

impl IndexVersion {
    pub(crate) fn version(&self) -> &str {
        match self {
            Self::Withdrawn { version, .. } => version,
            Self::Offered(offered) => &offered.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct OfferedVersion {
    pub(crate) version: String,
    /// When it was released, as the index says (ISO 8601).
    pub(crate) published: Option<String>,
    /// The range of plugin API versions of its manifest.
    pub(crate) api: String,
    /// The capabilities its manifest cannot work without.
    pub(crate) requires: Vec<String>,
    /// A page with its release notes.
    pub(crate) notes: Option<WireText>,
    pub(crate) package: IndexPackage,
}

/// Where a package lies and what it must be.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct IndexPackage {
    pub(crate) url: WireText,
    pub(crate) size: u64,
    /// In lower-case hex.
    pub sha256: String,
}
