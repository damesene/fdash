//! Counterpart of `packages/application/src/plugins/` and `plugins.ts`.

mod admin;
mod manifest;
mod pending_forms;
mod support;
mod types;

pub use admin::{PluginAdmin, PluginHosts, PluginLease};
pub use manifest::{
    ColumnType, FileSignature, ManifestCategory, ManifestColumn, ManifestCommand,
    ManifestCommandVariant, ManifestContentRule, ManifestFileType, ManifestForm, ManifestIcon,
    ManifestMagic, ManifestOperation, ManifestRendition, ManifestReport, ManifestSidePanel,
    ManifestVfsProvider, ManifestViewer, PluginCapabilities, PluginCommandPlacement,
    PluginContributions, PluginDownloadRole, PluginEntry, PluginFileAccess, PluginHostOffer,
    PluginManifestInfo, PluginPermissions, PluginRuntime,
};
pub use pending_forms::{NewForm, PendingForm, PendingForms};
pub use support::{
    JobPluginDirectory, PluginDirectory, PluginStoreAccess, PluginStoreCaller, PluginStoreRequest,
    PluginTaskSupport, StoreScope,
};
pub use types::{
    MessageLevel, PluginAction, PluginCategoryDeclaration, PluginColumnDeclaration,
    PluginCommandContext, PluginCommandDeclaration, PluginCommandVariant, PluginDownloadFormat,
    PluginFileTypeDeclaration, PluginFormRequest, PluginOperationDeclaration, PluginPages,
    PluginPendingChange, PluginPlanDraft, PluginPlanTemplate, PluginTaskOutput,
    PluginVfsProviderSummary, PluginView, ReportCell, ReportColumn, ReportTable,
    VfsProviderDeclaration,
};
