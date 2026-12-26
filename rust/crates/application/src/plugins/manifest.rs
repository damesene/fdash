//! A plugin manifest as the core reads it, and the capabilities this fdash offers.

use fdash_domain::{FormSchema, OutputKind, PluginId, text_enum};
use fdash_json::{Json, WireText};

/// A plugin manifest as the core reads it (brief 8.2), mapped from the contract's type by the
/// discovery adapter. Defaults are applied; ids are as written. Form schemas of operations and
/// `forms` stay opaque JSON here; the settings schema is typed, because the core checks settings
/// against it.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginManifestInfo {
    pub id: PluginId,
    pub name: WireText,
    pub version: String,
    /// The versions of the plugin API the plugin works with, as a range (`^0.1.0`).
    pub api: String,
    pub description: Option<WireText>,
    pub entry: PluginEntry,
    pub capabilities: PluginCapabilities,
    pub activation: Vec<String>,
    pub permissions: PluginPermissions,
    pub contributes: PluginContributions,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginEntry {
    pub server: Option<String>,
    pub runtime: PluginRuntime,
}

text_enum! {
    PluginRuntime {
        Js = "js",
        Wasm = "wasm",
    }
}

/// The capabilities (ADR-0020) a plugin cannot run without, and those it uses when offered.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PluginCapabilities {
    pub requires: Vec<String>,
    pub uses: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginPermissions {
    pub fs: PluginFileAccess,
    /// Hosts the plugin may reach.
    pub network: Vec<String>,
}

text_enum! {
    PluginFileAccess {
        None = "none",
        Read = "read",
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct PluginContributions {
    pub commands: Vec<ManifestCommand>,
    pub categories: Vec<ManifestCategory>,
    pub columns: Vec<ManifestColumn>,
    pub forms: Vec<ManifestForm>,
    pub reports: Vec<ManifestReport>,
    pub file_types: Vec<ManifestFileType>,
    /// The rendition role (ADR-0034): the files the plugin makes renditions of.
    pub renditions: Vec<ManifestRendition>,
    pub vfs_providers: Vec<ManifestVfsProvider>,
    pub operations: Vec<ManifestOperation>,
    pub viewers: Vec<ManifestViewer>,
    /// Pages for tabs of their own (ADR-0038).
    pub pages: Vec<ManifestPage>,
    /// Screens fdash draws, in tabs of their own (ADR-0050).
    pub screens: Vec<ManifestScreen>,
    /// The plugin's settings, edited by the owner (brief 8.8); secret fields are write-only.
    pub settings: Option<FormSchema>,
}

/// An icon file in the plugin folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestIcon {
    pub file: String,
    /// Its sanitised SVG markup, once the discovery read it.
    pub svg: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestCommand {
    pub id: String,
    pub title: WireText,
    pub placements: Vec<PluginCommandPlacement>,
    pub when: Option<String>,
    pub keys: Vec<String>,
    pub icon: Option<ManifestIcon>,
    pub variants: Vec<ManifestCommandVariant>,
    /// The menu category it is listed in (owner decision 2026-12-21).
    pub category: Option<String>,
    /// The id of the page it opens in a tab (ADR-0038).
    pub page: Option<String>,
}

text_enum! {
    /// Where a plugin command shows up (brief 8.6).
    PluginCommandPlacement {
        ContextMenu = "contextMenu",
        Toolbar = "toolbar",
        ActionDialog = "actionDialog",
        Palette = "palette",
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestCommandVariant {
    pub when: String,
    pub title: Option<WireText>,
    pub icon: Option<ManifestIcon>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestCategory {
    pub id: String,
    pub title: WireText,
    pub icon: Option<ManifestIcon>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestColumn {
    pub id: String,
    pub title: WireText,
    pub column_type: ColumnType,
}

text_enum! {
    /// What the cells of a plugin's column or report hold.
    ColumnType {
        Text = "text",
        Number = "number",
        /// Milliseconds since the Unix epoch.
        Date = "date",
        Badge = "badge",
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ManifestForm {
    pub id: String,
    pub title: WireText,
    pub schema: Json,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ManifestReport {
    pub id: String,
    pub title: WireText,
    pub columns: Vec<Json>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestFileType {
    pub id: String,
    pub title: WireText,
    pub extensions: Vec<String>,
    pub mime_types: Vec<String>,
    pub icon: ManifestIcon,
    pub badge: Option<WireText>,
    /// Content rules (ADR-0034, content probe); empty when the type declares none.
    pub content: Vec<ManifestContentRule>,
}

/// A content rule as the manifest declares it: magic bytes in lower-case hex, or the text test.
/// `check_manifest` refuses one that is both or neither.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestContentRule {
    pub priority: i64,
    pub magic: Option<Vec<ManifestMagic>>,
    pub text: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestMagic {
    pub offset: usize,
    pub hex: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestRendition {
    pub id: String,
    pub file_types: Vec<String>,
    pub extensions: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestVfsProvider {
    pub id: String,
    pub label: WireText,
    pub extensions: Vec<String>,
    pub signatures: Vec<FileSignature>,
}

/// A byte pattern at a fixed offset that identifies a file format (`PK\x03\x04` at 0 for zip).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileSignature {
    pub offset: usize,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ManifestOperation {
    pub id: String,
    pub title: WireText,
    pub output: OutputKind,
    /// The JSON Schema of its form.
    pub form: Option<Json>,
    pub download: Option<PluginDownloadRole>,
}

/// What a download format is (manifest `operations[].download`, ADR-0033): the operation packs its
/// inputs into one file of this type.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginDownloadRole {
    /// Names the format in "Download as..." ("Zip archive").
    pub label: WireText,
    /// Ends the file name (`.zip`).
    pub extension: String,
    pub mime: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestViewer {
    pub id: String,
    pub title: WireText,
    /// Relative to the plugin folder, `/`-separated (`dist/ui/index.html`).
    pub page: String,
    pub file_types: Vec<String>,
    pub extensions: Vec<String>,
    pub mime_types: Vec<String>,
    pub mobile: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestPage {
    pub id: String,
    pub title: WireText,
    pub page: String,
    pub mobile: bool,
}

/// What this fdash offers plugins: the versions of the plugin API it implements and host capabilities
/// (ADR-0020).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PluginHostOffer {
    /// The newest version of every line of the plugin API the host implements, newest first.
    pub api_versions: Vec<String>,
    pub capabilities: Vec<String>,
}

impl PluginHostOffer {
    /// The versions a plugin of `runtime` can run with: a component is linked with the newest one only.
    pub fn api_versions_for(&self, runtime: PluginRuntime) -> &[String] {
        match runtime {
            PluginRuntime::Js => &self.api_versions,
            PluginRuntime::Wasm => self.api_versions.get(..1).unwrap_or_default(),
        }
    }
}

/// A screen that fdash draws from the plugin's description (ADR-0050).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestScreen {
    pub id: String,
    pub title: WireText,
}
