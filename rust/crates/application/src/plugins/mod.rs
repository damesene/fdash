//! The plugin services: manifests, status, hosts, stored data, tasks and forms.

mod admin;
mod api_version;
mod applied_changes;
mod caller;
mod catalog;
mod check_manifest;
mod compatibility;
mod contributions;
mod crash_policy;
mod host_coordinator;
mod manager;
mod manifest;
mod memory_recycling;
mod pending_changes;
mod pending_forms;
mod plan_plugins;
mod shutdown;
mod state_records;
mod store;
mod support;
mod tasks;
mod types;

pub use admin::{PluginAdmin, PluginHosts, PluginLease};
pub use api_version::{ComponentApi, ComponentInterfaces};
pub use caller::PluginCaller;
pub use check_manifest::check_manifest;
pub(crate) use check_manifest::missing_capability_names;
pub use compatibility::incompatibility;
pub use crash_policy::{CrashPolicy, CrashVerdict, record_failure};
pub use host_coordinator::{PluginHostCoordinator, PluginHostCoordinatorDeps, PluginHostLimits};
pub use manager::{PluginManager, PluginManagerDeps};
pub use manifest::{
    ColumnType, FileSignature, ManifestCategory, ManifestColumn, ManifestCommand,
    ManifestCommandVariant, ManifestContentRule, ManifestFileType, ManifestForm, ManifestIcon,
    ManifestMagic, ManifestOperation, ManifestPage, ManifestRendition, ManifestReport,
    ManifestScreen, ManifestVfsProvider, ManifestViewer, PluginCapabilities,
    PluginCommandPlacement, PluginContributions, PluginDownloadRole, PluginEntry, PluginFileAccess,
    PluginHostOffer, PluginManifestInfo, PluginPermissions, PluginRuntime,
};
pub use pending_forms::{NewForm, PendingForm, PendingForms};
pub(crate) use plan_plugins::mount_plugins_launch;
pub use shutdown::{PluginShutdownDeps, StoppingPluginDirectory, stop_plugin_work};
pub use store::{
    MAX_PLUGIN_KEY_UNITS, MAX_PLUGIN_STORE_BYTES, MAX_PLUGIN_VALUE_BYTES, PluginStore,
};
pub use support::{
    JobPluginDirectory, PluginDirectory, PluginStoreAccess, PluginStoreCaller, PluginStoreRequest,
    PluginTaskSupport, StoreScope,
};
pub(crate) use tasks::plugin_plan;
pub use tasks::{MAX_REPORT_ROWS, PluginTasks, PluginTasksDeps};
pub use types::{
    MessageLevel, PluginAction, PluginCategoryDeclaration, PluginColumnDeclaration,
    PluginCommandContext, PluginCommandDeclaration, PluginCommandVariant, PluginDownloadFormat,
    PluginFileTypeDeclaration, PluginFormRequest, PluginOperationDeclaration, PluginPages,
    PluginPendingChange, PluginPlanDraft, PluginPlanTemplate, PluginSourceKnown, PluginTaskOutput,
    PluginVfsProviderSummary, PluginView, ReportCell, ReportColumn, ReportTable,
    VfsProviderDeclaration,
};
