//! The plugin manager: loading, enabling and disabling, and the changes of the next start.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::plugins::{
    ManifestOperation, ManifestPage, ManifestScreen, ManifestVfsProvider, ManifestViewer,
    PluginAdmin as _, PluginDirectory as _, PluginFileAccess, PluginManager, PluginManagerDeps,
    PluginPages, PluginPendingChange, PluginRuntime, PluginSourceKnown, PluginVfsProviderSummary,
};
use fdash_application::ports::{
    DisabledBy, DiscoveredPlugin, PackageOrigin, PluginDiscovery, PluginHostSpec, PluginKvScope,
    PluginKvStore as _, PluginPackageManager as _, PluginPackageUpload, PluginRegistry as _,
    PluginStateRecord, PluginStateRepository, byte_source,
};
use fdash_application::testing::{
    InMemoryPluginDiscovery, InMemoryPluginKvStore, InMemoryPluginPackageManager,
    InMemoryPluginStateRepository, RecordingEventPublisher, RecordingLogger, discovered, run,
    test_manifest,
};
use fdash_application::{CoreEvent, Revisioned};
use fdash_domain::{
    DomainError, DomainErrorCode, OutputKind, PluginSource, PluginStatus, ProviderId,
};
use fdash_json::Json;
use futures_util::future::join3;

use super::setup::{Plugins, offer};

fn packages() -> Vec<DiscoveredPlugin> {
    let mut zip = test_manifest("acme-zip");
    zip.contributes.vfs_providers = vec![ManifestVfsProvider {
        id: "zip".to_owned(),
        label: "Zip".into(),
        extensions: vec![".zip".to_owned()],
        signatures: Vec::new(),
    }];
    zip.contributes.operations = vec![ManifestOperation {
        id: "pack".to_owned(),
        title: "Pack".into(),
        output: OutputKind::File,
        form: None,
        download: None,
    }];
    let mut viewer = test_manifest("viewer");
    viewer.entry.server = None;
    let mut future = test_manifest("future");
    "^1.0.0".clone_into(&mut future.api);
    vec![
        discovered(zip, PluginSource::Builtin),
        discovered(viewer, PluginSource::Installed),
        discovered(future, PluginSource::Builtin),
    ]
}

fn setup() -> Plugins {
    Plugins::new(packages())
}

fn status_of(manager: &PluginManager, id: &str) -> PluginStatus {
    run(manager.get(id)).unwrap().plugin.status
}

fn enabled(id: &str) -> PluginStateRecord {
    PluginStateRecord {
        id: id.to_owned(),
        enabled: true,
        disabled_by: None,
        reason: None,
        crash_count: 0,
        installed_version: None,
        repository: None,
    }
}

#[test]
fn lists_every_package_with_its_status_after_loading() {
    let Plugins { manager, .. } = setup();
    let listed = run(manager.list()).unwrap();
    let listed: Vec<_> = listed
        .iter()
        .map(|view| (view.plugin.id.as_str(), view.plugin.status))
        .collect();
    let expected = [
        ("acme-zip", PluginStatus::Enabled),
        ("viewer", PluginStatus::Enabled),
        ("future", PluginStatus::Failed),
    ];
    assert_eq!(listed, expected);
    let viewer = run(manager.get("viewer")).unwrap();
    assert_eq!(viewer.plugin.source, PluginSource::Installed);
    let unknown = run(manager.get("nope")).unwrap_err();
    assert_eq!(unknown.code, DomainErrorCode::NotFound);
}

#[test]
fn lists_vfs_providers_with_their_full_ids() {
    let Plugins { manager, .. } = setup();
    let zip = PluginVfsProviderSummary {
        id: "acme-zip.zip".to_owned(),
        label: "Zip".into(),
        extensions: vec![".zip".to_owned()],
    };
    assert_eq!(run(manager.get("acme-zip")).unwrap().vfs_providers, [zip]);
    assert_eq!(run(manager.get("viewer")).unwrap().vfs_providers, []);
}

#[test]
fn disables_and_enables_without_a_restart_stores_and_announces_it() {
    let plugins = setup();
    let (manager, state) = (&plugins.manager, &plugins.state);
    let disabled = run(manager.disable("acme-zip")).unwrap();
    assert_eq!(disabled.plugin.status, PluginStatus::Disabled);
    let stored = PluginStateRecord {
        enabled: false,
        disabled_by: Some(DisabledBy::Owner),
        ..enabled("acme-zip")
    };
    assert_eq!(state.records(), [stored]);
    assert_eq!(run(manager.vfs_providers()), Ok(Vec::new()));
    let again = run(manager.enable("acme-zip")).unwrap();
    assert_eq!(again.plugin.status, PluginStatus::Enabled);
    assert_eq!(state.records(), [enabled("acme-zip")]);
    let providers = run(manager.vfs_providers()).unwrap();
    let ids: Vec<_> = providers
        .into_iter()
        .map(|provider| provider.provider_id)
        .collect();
    assert_eq!(ids, [ProviderId::parse("acme-zip.zip").unwrap()]);
    let announced = [CoreEvent::PluginsChanged, CoreEvent::PluginsChanged];
    assert_eq!(plugins.events.events.all(), announced);
}

#[test]
fn changes_and_announces_nothing_when_the_status_stays() {
    let plugins = setup();
    let enabled = run(plugins.manager.enable("acme-zip")).unwrap();
    assert_eq!(enabled.plugin.status, PluginStatus::Enabled);
    assert_eq!(plugins.state.records(), []);
    assert!(plugins.events.events.is_empty());
}

#[test]
fn refuses_to_enable_a_failed_plugin() {
    let refused = run(setup().manager.enable("future")).unwrap_err();
    assert_eq!(refused.code, DomainErrorCode::Conflict);
}

#[test]
fn stores_automatic_disabling_with_its_reason_and_the_installed_version() {
    let Plugins { manager, state, .. } = setup();
    run(manager.auto_disable("viewer", "3 crashes", 3)).unwrap();
    let stored = PluginStateRecord {
        enabled: false,
        disabled_by: Some(DisabledBy::Crashes),
        reason: Some("3 crashes".to_owned()),
        crash_count: 3,
        installed_version: Some("1.0.0".to_owned()),
        ..enabled("viewer")
    };
    assert_eq!(state.records(), [stored]);
    assert_eq!(status_of(&manager, "viewer"), PluginStatus::AutoDisabled);
}

#[test]
fn reads_stored_choices_at_the_next_start() {
    let first = setup();
    run(first.manager.disable("acme-zip")).unwrap();
    let second = Plugins::with_state(packages(), first.state);
    let status = status_of(&second.manager, "acme-zip");
    assert_eq!(status, PluginStatus::Disabled);
}

#[test]
fn marks_a_plugin_failed_without_storing_it() {
    let plugins = setup();
    run(plugins.manager.fail("acme-zip", "missing capability")).unwrap();
    let failed = run(plugins.manager.get("acme-zip")).unwrap();
    assert_eq!(failed.plugin.status, PluginStatus::Failed);
    let reason = failed.plugin.reason.as_deref();
    assert_eq!(reason, Some("missing capability"));
    assert_eq!(plugins.state.records(), []);
    assert_eq!(plugins.events.events.all(), [CoreEvent::PluginsChanged]);
}

#[test]
fn runs_changes_one_after_another_so_none_loses_a_revision() {
    let Plugins { manager, state, .. } = setup();
    let (first, second, third) = run(join3(
        manager.disable("acme-zip"),
        manager.disable("viewer"),
        manager.enable("acme-zip"),
    ));
    assert!(first.is_ok() && second.is_ok() && third.is_ok());
    let records = state.records();
    let stored: Vec<_> = records
        .iter()
        .map(|record| (record.id.as_str(), record.enabled))
        .collect();
    assert_eq!(stored, [("acme-zip", true), ("viewer", false)]);
}

/// A state file that can be read or not, and never written.
#[derive(Debug)]
struct BrokenState {
    is_readable: bool,
}

#[async_trait]
impl PluginStateRepository for BrokenState {
    async fn load(&self) -> Result<Revisioned<Vec<PluginStateRecord>>, DomainError> {
        let state = self.is_readable.then(Revisioned::default);
        state.ok_or_else(|| DomainError::new(DomainErrorCode::IoError, "unreadable"))
    }

    async fn replace(
        &self,
        _: Vec<PluginStateRecord>,
        _: u64,
    ) -> Result<Revisioned<Vec<PluginStateRecord>>, DomainError> {
        Err(DomainError::new(DomainErrorCode::IoError, "disk full"))
    }
}

fn manager_deps(state: Arc<dyn PluginStateRepository>) -> PluginManagerDeps {
    PluginManagerDeps {
        discovery: Arc::new(InMemoryPluginDiscovery(packages())),
        state,
        events: Arc::new(RecordingEventPublisher::default()),
        logger: Arc::new(RecordingLogger::default()),
        offer: offer(&[]),
        packages: None,
        kv: None,
    }
}

#[test]
fn keeps_the_old_status_when_storing_fails() {
    let state = Arc::new(BrokenState { is_readable: true });
    let manager = PluginManager::new(manager_deps(state));
    run(manager.load()).unwrap();
    let refused = run(manager.disable("acme-zip")).unwrap_err();
    assert_eq!(refused.code, DomainErrorCode::IoError);
    assert_eq!(status_of(&manager, "acme-zip"), PluginStatus::Enabled);
}

#[test]
fn stops_startup_when_the_stored_state_cannot_be_read() {
    let state = Arc::new(BrokenState { is_readable: false });
    let refused = run(PluginManager::new(manager_deps(state)).load());
    assert_eq!(refused.unwrap_err().code, DomainErrorCode::IoError);
}

#[test]
fn describes_how_to_run_an_enabled_plugin_and_refuses_others() {
    let Plugins { manager, .. } = setup();
    let expected = PluginHostSpec {
        plugin_id: "acme-zip".to_owned(),
        version: "1.0.0".to_owned(),
        location: "/plugins/acme-zip".to_owned(),
        server_entry: "server.js".to_owned(),
        runtime: PluginRuntime::Js,
    };
    assert_eq!(manager.host_spec("acme-zip"), Ok(expected));
    let no_code = manager.host_spec("viewer").unwrap_err();
    assert_eq!(no_code.code, DomainErrorCode::Unsupported);
    let failed = manager.host_spec("future").unwrap_err();
    assert_eq!(failed.code, DomainErrorCode::PluginError);
    let details = failed.details.unwrap();
    assert_eq!(details.get("status"), Some(&Json::from("failed")));
    let operations = run(manager.operations()).unwrap();
    assert_eq!(operations.len(), 1);
    assert_eq!(operations[0].operation_id, "pack");
    let form = r#"{"type":"object","properties":{}}"#;
    assert_eq!(operations[0].input_schema.to_text(), form);
}

#[test]
fn serves_the_pictures_of_a_plugin_with_only_described_screens() {
    let mut screens = test_manifest("screens");
    screens.permissions.fs = PluginFileAccess::Read;
    screens.capabilities.uses = vec!["screens".to_owned()];
    screens.contributes.screens = vec![ManifestScreen {
        id: "screens.a".to_owned(),
        title: "A".into(),
    }];
    let Plugins { manager, .. } = Plugins::new([discovered(screens, PluginSource::Builtin)]);
    let served = run(manager.pages("screens")).unwrap();
    assert_eq!(served.folders, [["assets".to_owned()]]);
}

#[test]
fn serves_the_folders_of_the_pages_of_an_enabled_plugin() {
    let mut pages = test_manifest("pages");
    pages.permissions.fs = PluginFileAccess::Read;
    pages.capabilities.uses = vec!["frame.tab".to_owned()];
    let viewer = |id: &str, page: &str| ManifestViewer {
        id: id.to_owned(),
        title: id.into(),
        page: page.to_owned(),
        file_types: Vec::new(),
        extensions: Vec::new(),
        mime_types: Vec::new(),
        mobile: false,
    };
    pages.contributes.viewers = vec![
        viewer("pages.a", "dist/ui/a.html"),
        viewer("pages.b", "dist/ui/b.html"),
    ];
    pages.contributes.pages = vec![ManifestPage {
        id: "pages.c".to_owned(),
        title: "C".into(),
        page: "panel/c.html".to_owned(),
        mobile: false,
    }];
    let packages = [
        discovered(pages, PluginSource::Builtin),
        discovered(test_manifest("plain"), PluginSource::Builtin),
    ];
    let Plugins { manager, .. } = Plugins::new(packages);
    let folder = |names: &[&str]| names.iter().map(|name| (*name).to_owned()).collect();
    let expected = PluginPages {
        plugin_id: "pages".to_owned(),
        version: "1.0.0".to_owned(),
        location: "/plugins/pages".to_owned(),
        folders: vec![
            folder(&["assets"]),
            folder(&["dist", "ui"]),
            folder(&["panel"]),
        ],
        reads_files: true,
    };
    assert_eq!(run(manager.pages("pages")), Ok(expected));
    run(manager.disable("pages")).unwrap();
    for id in ["pages", "plain", "nope"] {
        let refused = run(manager.pages(id)).unwrap_err();
        assert_eq!(refused.code, DomainErrorCode::NotFound);
    }
}

/// The plugin `staged` waits for its installation, which fails, and `viewer` for its removal with its
/// data.
#[test]
fn lists_pending_changes_and_applies_them_at_the_next_start() {
    let mut packages = InMemoryPluginPackageManager::default();
    let manifest = test_manifest("staged");
    packages.packages.insert("staged.tgz".to_owned(), manifest);
    packages.failing.insert("staged".to_owned());
    let packages = Arc::new(packages);
    let kv = Arc::new(InMemoryPluginKvStore::default());
    let state = Arc::new(InMemoryPluginStateRepository::new(vec![enabled("viewer")]));
    let start = || {
        let manager = PluginManager::new(PluginManagerDeps {
            packages: Some(packages.clone()),
            kv: Some(kv.clone()),
            ..manager_deps(state.clone())
        });
        run(manager.load()).unwrap();
        manager
    };
    let manager = start();
    assert!(!manager.has_pending_changes());

    let upload = PluginPackageUpload {
        file_name: "staged.tgz".to_owned(),
        size_bytes: None,
        data: byte_source(Bytes::new()),
        origin: None,
    };
    let token = run(packages.stage_install(upload)).unwrap().token;
    run(packages.commit(&token, false)).unwrap();
    let version = "1.0.0".to_owned();
    let viewer = ("viewer".to_owned(), version.clone());
    packages.installed.lock().unwrap().extend([viewer]);
    run(packages.stage_remove("viewer", true)).unwrap();
    run(manager.refresh_pending());
    assert!(manager.has_pending_changes());
    let staged = run(manager.get("staged")).unwrap();
    assert_eq!(staged.plugin.status, PluginStatus::Disabled);
    let install = PluginPendingChange::Install { version };
    assert_eq!(staged.pending, Some(install.clone()));
    assert_eq!(staged.pending_error, None);
    let refused = run(manager.enable("staged")).unwrap_err();
    assert_eq!(refused.code, DomainErrorCode::Conflict);

    let (scope, key) = (PluginKvScope::Global, "k".into());
    run(kv.set("viewer", &scope, &key, Json::Null, 100)).unwrap();
    let manager = start();
    assert_eq!(run(kv.get("viewer", &scope, &key)), Ok(None));
    assert_eq!(state.records(), []);
    let staged = run(manager.get("staged")).unwrap();
    assert_eq!(staged.pending, Some(install));
    let error = staged.pending_error.as_ref().unwrap();
    assert_eq!(error.code, DomainErrorCode::IoError);
}

/// Installs `tidy` 1.0.0 from `repository` and starts again.
struct Sources {
    packages: Arc<InMemoryPluginPackageManager>,
    kv: Arc<InMemoryPluginKvStore>,
    state: Arc<InMemoryPluginStateRepository>,
}

/// Finds what is installed.
#[derive(Debug)]
struct InstalledPackages(Arc<InMemoryPluginPackageManager>);

#[async_trait]
impl PluginDiscovery for InstalledPackages {
    async fn discover(&self) -> Vec<DiscoveredPlugin> {
        let installed = self.0.installed.lock().unwrap();
        let found = installed
            .keys()
            .map(|id| discovered(test_manifest(id), PluginSource::Installed));
        found.collect()
    }
}

impl Sources {
    fn new() -> Self {
        let mut packages = InMemoryPluginPackageManager::default();
        let manifest = test_manifest("tidy");
        packages.packages.insert("tidy".to_owned(), manifest);
        Self {
            packages: Arc::new(packages),
            kv: Arc::default(),
            state: Arc::default(),
        }
    }

    fn start(&self) -> PluginManager {
        let manager = PluginManager::new(PluginManagerDeps {
            packages: Some(self.packages.clone()),
            kv: Some(self.kv.clone()),
            discovery: Arc::new(InstalledPackages(self.packages.clone())),
            ..manager_deps(self.state.clone())
        });
        run(manager.load()).unwrap();
        manager
    }

    /// The manager after the installation, and whether the plugin still finds what it stored before.
    fn install(&self, repository: Option<&str>, keep_data: bool) -> (PluginManager, bool) {
        let (scope, key) = (PluginKvScope::Global, "k".into());
        run(self.kv.set("tidy", &scope, &key, Json::Null, 100)).unwrap();
        let origin = repository.map(|repository| PackageOrigin {
            repository: repository.to_owned(),
            plugin_id: "tidy".to_owned(),
            version: "1.0.0".to_owned(),
            replaces_same_version: true,
        });
        self.packages.installed.lock().unwrap().remove("tidy");
        let upload = PluginPackageUpload {
            file_name: "tidy".to_owned(),
            size_bytes: None,
            data: byte_source(Bytes::new()),
            origin,
        };
        let token = run(self.packages.stage_install(upload)).unwrap().token;
        run(self.packages.commit(&token, keep_data)).unwrap();
        let manager = self.start();
        let kept = run(self.kv.get("tidy", &scope, &key)).unwrap().is_some();
        (manager, kept)
    }
}

#[test]
fn a_plugin_from_another_source_starts_without_the_data_of_the_first() {
    let test = Sources::new();
    let (manager, kept) = test.install(None, false);
    assert!(kept, "nothing was known of the id before");
    assert_eq!(manager.source_of("tidy"), PluginSourceKnown::Upload);
    let (manager, kept) = test.install(Some("fdash"), false);
    assert!(!kept);
    assert_eq!(*test.packages.data_deleted.lock().unwrap(), ["tidy"]);
    let source = PluginSourceKnown::Repository("fdash".to_owned());
    assert_eq!(manager.source_of("tidy"), source);
    // An update from the same source keeps everything.
    assert!(test.install(Some("fdash"), false).1);
    // The owner may keep the data on purpose.
    let (manager, kept) = test.install(None, true);
    assert!(kept);
    assert_eq!(manager.source_of("tidy"), PluginSourceKnown::Upload);
    assert_eq!(manager.source_of("unknown"), PluginSourceKnown::Nothing);
}

#[test]
fn the_source_outlives_a_removal_that_keeps_the_data() {
    let test = Sources::new();
    test.install(Some("fdash"), false);
    run(test.packages.stage_remove("tidy", false)).unwrap();
    let manager = test.start();
    let source = PluginSourceKnown::Repository("fdash".to_owned());
    assert_eq!(manager.source_of("tidy"), source);
    assert!(!test.install(None, false).1);
    run(test.packages.stage_remove("tidy", true)).unwrap();
    let manager = test.start();
    assert_eq!(manager.source_of("tidy"), PluginSourceKnown::Nothing);
}

#[test]
fn a_plugin_does_not_run_before_the_data_of_the_one_from_elsewhere_is_gone() {
    let test = Sources::new();
    test.install(None, false);
    test.packages.keeps_data.store(true, Ordering::Relaxed);
    let (manager, _) = test.install(Some("fdash"), false);
    let plugin = &run(manager.get("tidy")).unwrap().plugin;
    assert_eq!(plugin.status, PluginStatus::Failed);
    let reason = "Its installation could not be finished: The data is in use. fdash tries again at the next start.";
    assert_eq!(plugin.reason.as_deref(), Some(reason));
    assert!(manager.has_pending_changes(), "the page offers the restart");
    // The record says whose data is there.
    assert_eq!(manager.source_of("tidy"), PluginSourceKnown::Upload);
    test.packages.keeps_data.store(false, Ordering::Relaxed);
    let manager = test.start();
    let plugin = &run(manager.get("tidy")).unwrap().plugin;
    assert_eq!(plugin.status, PluginStatus::Enabled);
    assert_eq!(*test.packages.data_deleted.lock().unwrap(), ["tidy"]);
    let source = PluginSourceKnown::Repository("fdash".to_owned());
    assert_eq!(manager.source_of("tidy"), source);
}

#[test]
fn finishing_a_change_twice_keeps_what_the_plugin_stored_in_between() {
    let test = Sources::new();
    test.install(None, false);
    let packages = &test.packages;
    packages.stays_unfinished.store(true, Ordering::Relaxed);
    assert!(!test.install(Some("fdash"), false).1);
    let (scope, key) = (PluginKvScope::Global, "k".into());
    run(test.kv.set("tidy", &scope, &key, Json::Null, 100)).unwrap();
    let manager = test.start();
    let kept = run(test.kv.get("tidy", &scope, &key)).unwrap();
    assert!(kept.is_some());
    assert_eq!(*packages.data_deleted.lock().unwrap(), ["tidy"]);
    let plugin = &run(manager.get("tidy")).unwrap().plugin;
    assert_eq!(plugin.status, PluginStatus::Enabled);
}

/// fdash 0.9 wrote no record for a plugin that was never switched off.
#[test]
fn a_removal_that_keeps_the_data_writes_down_whose_it_is() {
    let test = Sources::new();
    let installed = ("tidy".to_owned(), "1.0.0".to_owned());
    test.packages.installed.lock().unwrap().extend([installed]);
    run(test.packages.stage_remove("tidy", false)).unwrap();
    let manager = test.start();
    assert_eq!(manager.source_of("tidy"), PluginSourceKnown::Upload);
    assert!(!test.install(Some("fdash"), false).1);
}

#[test]
fn a_plugin_the_owner_switched_off_stays_off_when_it_comes_from_elsewhere() {
    for (by, status) in [
        (DisabledBy::Owner, PluginStatus::Disabled),
        (DisabledBy::Crashes, PluginStatus::Enabled),
    ] {
        let test = Sources::new();
        let off = PluginStateRecord {
            enabled: false,
            disabled_by: Some(by),
            ..enabled("tidy")
        };
        run(test.state.replace(vec![off], 0)).unwrap();
        let (manager, kept) = test.install(Some("fdash"), false);
        assert!(!kept);
        assert_eq!(run(manager.get("tidy")).unwrap().plugin.status, status);
    }
}

#[test]
fn switching_a_plugin_off_does_not_change_where_it_came_from() {
    let from_fdash = PluginStateRecord {
        repository: Some("fdash".to_owned()),
        ..enabled("tidy")
    };
    let state = Arc::new(InMemoryPluginStateRepository::new(vec![from_fdash]));
    let packages = [discovered(test_manifest("tidy"), PluginSource::Installed)];
    let Plugins { manager, .. } = Plugins::with_state(packages, state);
    let disabled = run(manager.disable("tidy")).unwrap();
    assert_eq!(disabled.repository.as_deref(), Some("fdash"));
    let source = PluginSourceKnown::Repository("fdash".to_owned());
    assert_eq!(manager.source_of("tidy"), source);
}
