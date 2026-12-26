//! The ports: what the application needs of the outside world.

mod access_policy;
mod application_lifecycle;
mod blocking_vfs;
mod byte_source;
mod cancellation;
mod clock;
mod download_scheduler;
mod drives;
mod event_publisher;
mod file_replacement;
mod http_client;
mod id_generator;
mod identity_provider;
mod job_repository;
mod job_scheduler;
mod logger;
mod message_transport;
mod plan_store;
mod platform;
mod plugin_asset_reader;
mod plugin_discovery;
mod plugin_guest;
mod plugin_host_pool;
mod plugin_index_store;
mod plugin_kv_store;
mod plugin_package_manager;
mod plugin_registry;
mod plugin_repository_client;
mod plugin_settings_repository;
mod plugin_state_repository;
mod plugin_vfs_provider_factory;
mod process_launcher;
mod rendition_cache;
mod root_registry;
mod task_spawner;
mod text_scanner;
mod upload_scheduler;
mod url_signer;
mod user_data_store;
mod user_settings_repository;
mod vfs_provider;
mod waiting_lines;
mod worker_pool;

pub use access_policy::{AccessAction, AccessPolicy, AccessResource};
pub use application_lifecycle::ApplicationLifecycle;
pub use blocking_vfs::{BlockingRoots, BlockingVfs, ListingReader};
pub use byte_source::{ByteReader, ByteSource, BytesReader, FileWriter, byte_source};
pub use cancellation::{CancelOnDrop, CancelSignal, CancelSource};
pub use clock::Clock;
pub use download_scheduler::{DownloadFile, DownloadScheduler};
pub use drives::{Drive, DrivePlace, Drives, Volume};
pub use event_publisher::EventPublisher;
pub use file_replacement::{FileReplacement, NewTime, NotCarried, OriginalFile};
pub use http_client::{HttpClient, HttpRequest, HttpResponse};
pub use id_generator::IdGenerator;
pub use identity_provider::{IdentityProvider, RequestMeta};
pub use job_repository::{
    EndedPageTask, FinishedJobFilter, FinishedJobs, JobListFilter, JobLogEntry, JobOwner,
    JobRepository, LeftFiles, RecordedStepPage, RecordedStepPageRequest,
};
pub use job_scheduler::{DraftChange, JobScheduler};
pub use logger::{LogLevel, Logger, error_field};
pub use message_transport::{
    Held, IncomingStream, LinkClosed, LinkEvent, LinkEvents, MessageTransport, OutgoingStream,
    StreamError,
};
pub use plan_store::{PlanStore, StoredPlan};
pub use platform::{Platform, PlatformCapabilities, PlatformHost};
pub use plugin_asset_reader::{PluginAsset, PluginAssetReader};
pub use plugin_discovery::{DiscoveredPlugin, PluginDiscovery, UnreadablePackage};
pub use plugin_guest::{
    Activate, CloseMount, ComputeColumn, GuestBytes, GuestExport, InvokeCommand, ListMount,
    OpenMount, PluginColumnEntry, PluginGuestAnswer, PluginGuestCall, PluginRendition, ReadMount,
    Render, RunScreen, StatMount,
};
pub use plugin_host_pool::{
    HOST_UNAVAILABLE, PluginHelloAnswer, PluginHostCall, PluginHostEvent, PluginHostExitReason,
    PluginHostListener, PluginHostPool, PluginHostSpec,
};
pub use plugin_index_store::{PluginIndexStore, StoredIndex};
pub use plugin_kv_store::{PluginKvScope, PluginKvStore};
pub use plugin_package_manager::{
    AppliedPluginChange, PackageOrigin, PendingPluginChange, PluginChangeEffect,
    PluginPackageManager, PluginPackageUpload, StagedPluginPackage,
};
pub use plugin_registry::PluginRegistry;
pub use plugin_repository_client::{IndexAnswer, PluginRepositoryClient, RepositoryProblem};
pub use plugin_settings_repository::PluginSettingsRepository;
pub use plugin_state_repository::{DisabledBy, PluginStateRecord, PluginStateRepository};
pub use plugin_vfs_provider_factory::{MountOpenRequest, PluginVfsProviderFactory};
pub use process_launcher::{
    ExitStatus, KillSignal, ManagedProcess, ProcessLauncher, ProcessPermissions, ProcessSpec,
    Program, StartedProcess,
};
pub use rendition_cache::{CachedRendition, Placeholder, RenditionCache, RenditionInfo};
pub use root_registry::RootRegistry;
pub use task_spawner::TaskSpawner;
pub use text_scanner::{
    CountedSteps, OTHER_BEGINNING, SOURCE_CHANGED, ScannedFile, TextEncoding, TextMatch, TextPart,
    TextScanEvent, TextScanEvents, TextScanRequest, TextScanTask, TextScanner, TextSearch,
    TextTail, WantedMatches,
};
pub use upload_scheduler::{UploadFileOutcome, UploadFileTicket, UploadScheduler};
pub use url_signer::UrlSigner;
pub use user_data_store::{
    NewUserDataItem, UserDataItem, UserDataKey, UserDataShape, UserDataStore,
};
pub use user_settings_repository::UserSettingsRepository;
pub use vfs_provider::{
    ByteRange, EntryParts, ListOptions, OpenedContent, OpenedFile, ReadOptions, RenameOptions,
    VfsProvider, WriteOptions,
};
pub use waiting_lines::WaitingLines;
pub use worker_pool::{
    DownloadLaunch, JobSearch, NoRecordedSteps, OrphanCleanup, PlanPlugin, PlanPluginsLaunch,
    PluginTaskLaunch, RecordedStepSource, StartedWorker, StepOutput, WorkerEvent, WorkerExitReason,
    WorkerHandle, WorkerLogLine, WorkerPool, WorkerResult, WorkerStartRequest,
};
