//! Plugins as the core sees them. The adapters that cross the process boundary map the plugin runtime
//! interface (ADR-0023) to these.

use fdash_domain::{
    ConflictPolicy, DomainError, FormSchema, FormValues, Operation, OutputKind, Plugin, ProviderId,
    TemplateOperation, VfsPath, text_enum,
};
use fdash_json::{Json, Record, WireText};

use super::{
    ColumnType, FileSignature, ManifestContentRule, ManifestPage, ManifestRendition,
    ManifestScreen, ManifestViewer, PluginCommandPlacement, PluginDownloadRole, PluginPermissions,
};

/// A change staged for the next start (brief 8.4).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PluginPendingChange {
    Install { version: String },
    Upgrade { version: String },
    Remove,
}

/// What fdash remembers of where a plugin came from (ADR-0047, 4), also after it was removed without its data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PluginSourceKnown {
    Nothing,
    Upload,
    /// The id of the repository.
    Repository(String),
}

impl PluginSourceKnown {
    /// Whether a package from `repository` (`None`: an upload) takes the place of one from elsewhere.
    pub fn is_other_than(&self, repository: Option<&str>) -> bool {
        match self {
            Self::Nothing => false,
            Self::Upload => repository.is_some(),
            Self::Repository(known) => repository != Some(known),
        }
    }
}

/// A plugin as listed to the owner: its status plus what the manifest says about it. A plugin with an
/// invalid manifest contributes nothing.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginView {
    pub plugin: Plugin,
    pub name: WireText,
    pub description: Option<WireText>,
    pub permissions: PluginPermissions,
    /// The plugin repository it was installed from; absent for a built-in plugin and an uploaded package.
    pub repository: Option<String>,
    pub pending: Option<PluginPendingChange>,
    /// Set when applying the pending change at the last start failed.
    pub pending_error: Option<DomainError>,
    pub commands: Vec<PluginCommandDeclaration>,
    /// Command categories it declares (owner decision 2026-12-21).
    pub categories: Vec<PluginCategoryDeclaration>,
    /// The capabilities its manifest requires or uses (ADR-0020).
    pub capabilities: Vec<String>,
    /// Viewer pages it contributes (brief 8.7).
    pub viewers: Vec<ManifestViewer>,
    /// Pages for tabs of their own (ADR-0038).
    pub pages: Vec<ManifestPage>,
    pub screens: Vec<ManifestScreen>,
    /// File types with icons it contributes (OQ-7).
    pub file_types: Vec<PluginFileTypeDeclaration>,
    /// Download formats: its operations with the download role (ADR-0033).
    pub downloads: Vec<PluginDownloadFormat>,
    /// The schema of its settings (brief 8.8); absent when it has none.
    pub settings: Option<FormSchema>,
    /// Columns of the details list it computes (brief 8.6).
    pub columns: Vec<PluginColumnDeclaration>,
    /// Its VFS providers (brief 8.6) as a client needs them to tell a file that may open as a folder
    /// from one that cannot (m6-plan item 17).
    pub vfs_providers: Vec<PluginVfsProviderSummary>,
    /// Its rendition role (ADR-0034).
    pub renditions: Vec<ManifestRendition>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginDownloadFormat {
    pub operation_id: String,
    pub role: PluginDownloadRole,
}

/// A VFS provider as listed: its full id, label and extensions (lower case, with the dot).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginVfsProviderSummary {
    pub id: String,
    pub label: WireText,
    pub extensions: Vec<String>,
}

/// A column a plugin computes for listed entries; `id` is the full manifest id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginColumnDeclaration {
    pub id: String,
    pub title: WireText,
    pub column_type: ColumnType,
}

/// A file type (OQ-7): what it matches and its icon, sanitised SVG markup.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginFileTypeDeclaration {
    pub id: String,
    pub title: WireText,
    pub extensions: Vec<String>,
    pub mime_types: Vec<String>,
    pub icon_svg: String,
    pub badge: Option<WireText>,
    /// Content rules (ADR-0034); empty when the type declares none.
    pub content: Vec<ManifestContentRule>,
}

/// Where an enabled plugin's pages are (brief 8.7): its folder, the folders below it that hold page
/// files (each page's folder and `assets`) and whether its manifest grants reading files.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginPages {
    pub plugin_id: String,
    pub version: String,
    pub location: String,
    pub folders: Vec<Vec<String>>,
    pub reads_files: bool,
}

/// A command a plugin contributes (manifest `contributes.commands`, brief 8.6).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginCommandDeclaration {
    pub id: String,
    pub title: WireText,
    pub placements: Vec<PluginCommandPlacement>,
    pub when: Option<String>,
    /// Recommended keys; the keymap applies them only when free.
    pub keys: Vec<String>,
    /// Sanitised SVG markup of its icon (ADR-0026).
    pub icon_svg: Option<String>,
    /// Titles and icons by state (ADR-0025).
    pub variants: Vec<PluginCommandVariant>,
    /// The menu category it is listed in (owner decision 2026-12-21).
    pub category: Option<String>,
    /// The id of the page it opens in a tab (ADR-0038).
    pub page: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginCommandVariant {
    pub when: String,
    pub title: Option<WireText>,
    pub icon_svg: Option<String>,
}

/// A command category a plugin declares: the submenu's title and icon.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginCategoryDeclaration {
    pub id: String,
    pub title: WireText,
    /// Sanitised SVG markup of its icon (ADR-0026).
    pub icon_svg: Option<String>,
}

/// Where a plugin command was invoked (brief 8.5).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PluginCommandContext {
    pub selection: Vec<VfsPath>,
    /// The folder of the active panel; absent in the roots overview.
    pub cwd: Option<VfsPath>,
    /// `single` or `dual` today; open, so a new layout needs no new plugin API.
    pub layout: String,
    /// `fine` or `coarse`.
    pub pointer: String,
    /// The answer to a form the plugin opened, checked against its schema.
    pub form_values: Option<FormValues>,
    /// The `context` the plugin gave that form.
    pub form_context: Option<Json>,
}

/// A form a plugin command opens (brief 8.6); answering it runs `submit_command`.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginFormRequest {
    pub title: WireText,
    pub schema: FormSchema,
    pub initial_values: Option<Json>,
    pub submit_command: String,
    pub context: Option<Json>,
}

/// A plan a plugin proposes (a command's `submitPlan`, a task's result), before the core gives it an
/// id and validates it. Paths and names are already core values; the plugin's operations run as
/// this plugin's (`PluginOperation::plugin_id` is always the proposing plugin).
#[derive(Debug, Clone, PartialEq)]
pub struct PluginPlanDraft {
    pub title: WireText,
    pub operations: Vec<Operation>,
    pub conflict_policy: ConflictPolicy,
}

/// A job a plugin's command creates to wait for Start (ADR-0027): its operations' outputs are names
/// below the folder chosen at Start. Paths and names are already core values; the operations run as
/// the proposing plugin's.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginPlanTemplate {
    pub title: WireText,
    pub operations: Vec<TemplateOperation>,
    pub conflict_policy: ConflictPolicy,
}

text_enum! {
    MessageLevel {
        Info = "info",
        Warning = "warning",
        Error = "error",
    }
}

/// What a plugin command answers (brief 8.5), as the plugin host adapter read it.
#[derive(Debug, Clone, PartialEq)]
pub enum PluginAction {
    None,
    ShowMessage {
        level: MessageLevel,
        text: WireText,
    },
    /// A form in the JSON Schema subset (API 5.1.0, capability `forms`).
    OpenForm(PluginFormRequest),
    StartTask {
        task_id: String,
        input: Json,
        label: Option<WireText>,
    },
    SubmitPlan(PluginPlanDraft),
    OpenPath(VfsPath),
    /// A job that waits for Start (API 0.2, capability `jobs.drafts`).
    CreateDraft(PluginPlanTemplate),
}

/// A table a plugin task produced (brief 8.6 reports): `JobReport` of the application layer in
/// TypeScript. The job itself keeps only its title and size ([`fdash_domain::JobReport`]).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ReportTable {
    pub title: Option<WireText>,
    pub columns: Vec<ReportColumn>,
    /// Cells by column id.
    pub rows: Vec<Record<ReportCell>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReportColumn {
    pub id: WireText,
    pub title: WireText,
    pub kind: ColumnType,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ReportCell {
    Text(WireText),
    Number(f64),
    Boolean(bool),
    Null,
}

/// What a succeeded plugin task returned (brief 8.5: `{ plan?, report? }`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PluginTaskOutput {
    pub plan: Option<PluginPlanDraft>,
    pub report: Option<ReportTable>,
}

/// A VFS provider an enabled plugin contributes (manifest `contributes.vfsProviders`): it opens
/// matching files as read-only folders (brief 8.6).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VfsProviderDeclaration {
    pub provider_id: ProviderId,
    pub plugin_id: String,
    pub label: WireText,
    /// Lower-case, with the dot: `.zip`, `.tar.gz`.
    pub extensions: Vec<String>,
    /// Any one matching confirms the format; none declared means extension only.
    pub signatures: Vec<FileSignature>,
}

/// An operation an enabled plugin contributes (manifest `contributes.operations`), run as a step
/// inside a job worker. `input_schema` is the JSON Schema of its form.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginOperationDeclaration {
    pub plugin_id: String,
    pub operation_id: String,
    pub title: WireText,
    /// Kind of each declared output, for the plan validator.
    pub output: OutputKind,
    pub input_schema: Json,
    /// Its download role (ADR-0033): the operation packs its inputs into one file of this type.
    pub download: Option<PluginDownloadRole>,
}
