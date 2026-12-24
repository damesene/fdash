//! Counterpart of `packages/application/src/renditions/file-roles.ts`.

/// A rendition role of an enabled plugin.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenditionProvider {
    pub plugin_id: String,
    pub version: String,
    /// The id of the rendition in the plugin's manifest.
    pub rendition_id: String,
    pub file_types: Vec<String>,
    pub extensions: Vec<String>,
}
