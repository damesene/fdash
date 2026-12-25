//! The index of a plugin repository as it was read and checked.

use fdash_json::WireText;

/// What a repository offers. Broken entries are left out and named in `skipped`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginIndex {
    pub name: WireText,
    pub homepage: Option<WireText>,
    pub plugins: Vec<IndexedPlugin>,
    pub skipped: Vec<WireText>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IndexedPlugin {
    pub id: String,
    pub name: WireText,
    pub description: Option<WireText>,
    /// The newest first, each version once.
    pub versions: Vec<IndexVersion>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IndexVersion {
    /// Never offered; whoever has it sees the reason.
    Withdrawn {
        version: String,
        reason: WireText,
    },
    Offered(OfferedVersion),
}

impl IndexVersion {
    pub fn version(&self) -> &str {
        match self {
            Self::Withdrawn { version, .. } => version,
            Self::Offered(offered) => &offered.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OfferedVersion {
    pub version: String,
    /// When it was released, as the index says (ISO 8601).
    pub published: Option<String>,
    /// The range of plugin API versions of its manifest.
    pub api: String,
    /// The capabilities its manifest cannot work without.
    pub requires: Vec<String>,
    /// A page with its release notes.
    pub notes: Option<WireText>,
    pub package: IndexPackage,
}

/// Where a package lies and what it must be.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IndexPackage {
    pub url: WireText,
    pub size: u64,
    /// In lower-case hex.
    pub sha256: String,
}
