//! Installing, upgrading and removing plugin packages on disk.

use std::fmt::Debug;
use std::fs;
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use fdash_adapters::plugins::FsPluginDiscovery;
use fdash_adapters::plugins::package::{
    FsPluginPackageManager, FsPluginPackageManagerOptions, PLUGIN_PACKAGE_LIMITS,
    PluginPackageLimits,
};
use fdash_application::plugins::{PluginHostOffer, PluginPendingChange};
use fdash_application::ports::{
    AppliedPluginChange, Clock, PackageOrigin, PluginDiscovery as _, PluginPackageManager as _,
    PluginPackageUpload, StagedPluginPackage, byte_source,
};
use fdash_application::testing::{FakeClock, RecordingLogger};
use fdash_contracts::plugin_runtime::PLUGIN_API_VERSION;
use fdash_domain::{DomainError, DomainErrorCode, PluginSource};
use futures_util::{StreamExt as _, stream};

use crate::folder::{Folder, run};
use crate::zip_writer::{Entry, entry, file, zip};

/// The WebAssembly test plugin, built for the current version of the plugin API.
const COMPONENT: &[u8] = include_bytes!("../../../../../tooling/wasm-test-plugin/plugin.wasm");

/// A clock that can hold up who asks it for the time.
#[derive(Debug, Default)]
struct HoldingClock {
    /// The next question says that it has come, and is answered when this ends.
    hold: Mutex<Option<(mpsc::Sender<()>, mpsc::Receiver<()>)>>,
}

impl Clock for HoldingClock {
    fn now(&self) -> i64 {
        let hold = self.hold.lock().unwrap().take();
        if let Some((come, release)) = hold {
            come.send(()).unwrap();
            assert!(release.recv().is_err());
        }
        1_000
    }

    fn elapsed(&self) -> i64 {
        1_000
    }
}

struct Setup {
    folder: Folder,
    manager: FsPluginPackageManager,
    discovery: FsPluginDiscovery,
}

fn setup() -> Setup {
    setup_with(PLUGIN_PACKAGE_LIMITS)
}

fn setup_with(limits: PluginPackageLimits) -> Setup {
    setup_at(limits, Arc::new(FakeClock::new(1_000)))
}

fn setup_at(limits: PluginPackageLimits, clock: Arc<dyn Clock>) -> Setup {
    setup_for(&["0.1.0"], limits, clock)
}

fn setup_for(api_versions: &[&str], limits: PluginPackageLimits, clock: Arc<dyn Clock>) -> Setup {
    let folder = Folder::new();
    folder.make("builtin/checksum");
    let logger = Arc::new(RecordingLogger::default());
    let manager = FsPluginPackageManager::new(FsPluginPackageManagerOptions {
        plugins_dir: folder.file("plugins"),
        builtin_dir: folder.file("builtin"),
        data_dir: folder.file("plugin-data"),
        offer: PluginHostOffer {
            api_versions: api_versions.iter().map(|&version| version.into()).collect(),
            capabilities: Vec::new(),
        },
        clock,
        logger: Arc::<RecordingLogger>::clone(&logger),
        limits,
    });
    let discovery = FsPluginDiscovery {
        builtin_dir: folder.file("builtin"),
        installed_dir: folder.file("plugins"),
        logger,
    };
    Setup {
        folder,
        manager,
        discovery,
    }
}

fn manifest(id: &str, version: &str) -> String {
    manifest_with(id, version, r#""api":"^0.1.0""#)
}

fn manifest_with(id: &str, version: &str, fields: &str) -> String {
    format!(
        r#"{{"id":"{id}","name":"Plugin {id}","version":"{version}","permissions":{{"fs":"read","network":["api.example.org"]}},{fields}}}"#
    )
}

fn package(entries: &[Entry]) -> PluginPackageUpload {
    let bytes = zip(entries);
    PluginPackageUpload {
        file_name: "plugin.fdplug".to_owned(),
        size_bytes: bytes.len().try_into().ok(),
        data: byte_source(bytes),
        origin: None,
    }
}

/// The package of a plugin with its manifest at the top.
fn plugin(id: &str, version: &str) -> PluginPackageUpload {
    package(&[entry("manifest.json", &manifest(id, version))])
}

fn code<T: Debug>(result: Result<T, DomainError>) -> DomainErrorCode {
    result.unwrap_err().code
}

fn install(version: &str) -> PluginPendingChange {
    let version = version.to_owned();
    PluginPendingChange::Install { version }
}

impl Setup {
    async fn stage(&self, id: &str, version: &str) -> StagedPluginPackage {
        self.manager
            .stage_install(plugin(id, version))
            .await
            .unwrap()
    }

    async fn confirm(&self, id: &str, version: &str) {
        let staged = self.stage(id, version).await;
        self.manager.commit(&staged.token, false).await.unwrap();
    }

    async fn install(&self, id: &str, version: &str) {
        self.confirm(id, version).await;
        self.apply().await;
    }

    /// Applies and finishes what is pending; the plugins with their errors.
    async fn apply(&self) -> Vec<(String, Option<DomainErrorCode>)> {
        let mut applied = Vec::new();
        for AppliedPluginChange { change, error, .. } in self.manager.apply_pending().await {
            if error.is_none() {
                let finished = self.manager.finish_applied(&change.plugin_id).await;
                finished.unwrap();
            }
            applied.push((change.plugin_id, error.map(|error| error.code)));
        }
        applied
    }

    /// The pending changes: the plugin and whether its data goes too.
    async fn pending(&self) -> Vec<(String, bool)> {
        let pending = self.manager.list_pending().await.unwrap().into_iter();
        pending
            .map(|change| (change.plugin_id, change.delete_data))
            .collect()
    }

    async fn installed(&self) -> Vec<String> {
        let found = self.discovery.discover().await.into_iter();
        let installed = found.filter(|plugin| plugin.source == PluginSource::Installed);
        installed
            .map(|plugin| {
                let manifest = plugin.package.unwrap();
                format!("{}@{}", manifest.id, manifest.version)
            })
            .collect()
    }
}

#[test]
fn stages_a_package_confirms_it_and_installs_it_at_the_next_start() {
    let setup = setup();
    run(async {
        let upload = package(&[entry("movies/manifest.json", &manifest("movies", "1.0.0"))]);
        let staged = setup.manager.stage_install(upload).await.unwrap();
        assert_eq!(staged.plugin_id, "movies");
        assert_eq!(staged.name.to_string_lossy(), "Plugin movies");
        assert_eq!((&*staged.version, &staged.upgrade_from), ("1.0.0", &None));
        assert_eq!(staged.permissions.network, ["api.example.org"]);
        assert_eq!(staged.expires_at, 1_000 + 30 * 60_000);
        assert_eq!(staged.token.len(), 32);
        assert_eq!(setup.pending().await, []);

        let pending = setup.manager.commit(&staged.token, false).await.unwrap();
        assert_eq!(
            (&*pending.plugin_id, pending.change),
            ("movies", install("1.0.0"))
        );
        assert_eq!(pending.manifest.unwrap().name, staged.name);
        assert_eq!(setup.installed().await, [""; 0]);

        assert_eq!(setup.apply().await, [("movies".to_owned(), None)]);
        assert_eq!(setup.installed().await, ["movies@1.0.0"]);
        assert_eq!(setup.pending().await, []);
    });
    assert_eq!(setup.folder.names("plugins"), [".pending", "movies"]);
    assert_eq!(setup.folder.names("plugins/.pending"), [""; 0]);
}

#[test]
fn upgrades_an_installed_plugin_replacing_its_version_folder() {
    let setup = setup();
    run(async {
        setup.install("movies", "1.0.0").await;
        let second = setup.stage("movies", "1.2.0").await;
        assert_eq!(second.upgrade_from.as_deref(), Some("1.0.0"));
        let pending = setup.manager.commit(&second.token, false).await.unwrap();
        let version = "1.2.0".to_owned();
        assert_eq!(pending.change, PluginPendingChange::Upgrade { version });
        setup.apply().await;
        assert_eq!(setup.installed().await, ["movies@1.2.0"]);
    });
    assert_eq!(setup.folder.names("plugins/movies"), ["1.2.0"]);
}

#[test]
fn removes_a_plugin_at_the_next_start_with_its_data_only_when_asked() {
    let setup = setup();
    run(async {
        for id in ["keep", "drop"] {
            setup.confirm(id, "1.0.0").await;
            setup
                .folder
                .write(&format!("plugin-data/{id}/settings.json"), "{}");
        }
        setup.apply().await;
        setup.manager.stage_remove("keep", false).await.unwrap();
        setup.manager.stage_remove("drop", true).await.unwrap();
        let expected = [("drop".to_owned(), true), ("keep".to_owned(), false)];
        assert_eq!(setup.pending().await, expected);
        setup.apply().await;
        assert_eq!(setup.installed().await, [""; 0]);
    });
    assert_eq!(setup.folder.names("plugin-data"), ["keep"]);
}

#[test]
fn refuses_to_stage_the_removal_of_an_id_that_is_no_plugin_id() {
    let setup = setup();
    run(async {
        setup.install("demo", "1.0.0").await;
        for id in ["demo/../demo", "../plugins/demo", ""] {
            let refused = setup.manager.stage_remove(id, true).await;
            assert_eq!(code(refused), DomainErrorCode::NotFound, "{id}");
        }
        assert_eq!(setup.pending().await, []);
    });
}

/// A start that crashed after moving the package into place but before removing its pending folder
/// left a folder with neither marker; the next start finishes the cleanup (M5-14).
#[test]
fn removes_a_pending_folder_left_without_a_package_or_removal_marker() {
    let setup = setup();
    run(async {
        setup.install("demo", "1.0.0").await;
        let leftover = "plugins/.pending/demo/previous/0.9.0/manifest.json";
        setup.folder.write(leftover, "{}");
        assert_eq!(setup.apply().await, []);
        assert_eq!(setup.installed().await, ["demo@1.0.0"]);
    });
    assert_eq!(setup.folder.names("plugins/.pending"), [""; 0]);
}

/// An upgrade from a repository, and what a start that stopped had done of it: every step up to this one.
#[test]
fn a_start_finishes_an_upgrade_that_the_one_before_left_at_any_step() {
    for step in 0..=5 {
        let setup = setup();
        let files = &setup.folder;
        run(async {
            setup.install("movies", "1.0.0").await;
            let upload = downloaded(plugin("movies", "2.0.0"), "movies", "2.0.0");
            let staged = setup.manager.stage_install(upload).await.unwrap();
            setup.manager.commit(&staged.token, true).await.unwrap();
        });
        let moves = [
            ("plugins/movies", "plugins/.pending/movies/previous"),
            ("plugins/.pending/movies/package", "plugins/movies/2.0.0"),
        ];
        if step >= 1 {
            let moving = r#"{"version":"2.0.0","upgrade":true}"#;
            files.write("plugins/.pending/movies/moving.json", moving);
        }
        if step >= 2 {
            fs::rename(files.file(moves[0].0), files.file(moves[0].1)).unwrap();
        }
        if step >= 3 {
            files.make("plugins/movies");
        }
        if step >= 4 {
            fs::rename(files.file(moves[1].0), files.file(moves[1].1)).unwrap();
        }
        if step >= 5 {
            fs::remove_dir_all(files.file(moves[0].1)).unwrap();
        }
        run(async {
            // The start after it may stop before the change is finished as well.
            for _ in 0..2 {
                let applied = setup.manager.apply_pending().await;
                let [AppliedPluginChange { change, error, .. }] = &*applied else {
                    panic!("step {step}: {applied:?}");
                };
                assert_eq!(error, &None, "step {step}");
                let version = "2.0.0".to_owned();
                assert_eq!(change.change, PluginPendingChange::Upgrade { version });
                assert_eq!(change.repository.as_deref(), Some("fdash"));
                assert!(change.keep_data);
                assert_eq!(setup.installed().await, ["movies@2.0.0"]);
                // It is done, so it is not listed and cannot be cancelled.
                assert_eq!(setup.pending().await, []);
                let cancelled = setup.manager.cancel_pending("movies").await;
                assert_eq!(code(cancelled), DomainErrorCode::NotFound);
            }
            setup.manager.finish_applied("movies").await.unwrap();
            assert_eq!(setup.apply().await, []);
        });
        assert_eq!(files.names("plugins/.pending"), [""; 0]);
    }
}

#[test]
fn puts_the_version_back_that_a_stopped_start_had_moved_aside() {
    let setup = setup();
    run(async {
        setup.install("movies", "1.0.0").await;
        setup.confirm("movies", "2.0.0").await;
        let files = &setup.folder;
        files.write(
            "plugins/.pending/movies/moving.json",
            r#"{"version":"2.0.0","upgrade":true}"#,
        );
        let previous = files.file("plugins/.pending/movies/previous");
        fs::rename(files.file("plugins/movies"), previous).unwrap();
        // The package cannot move here.
        files.write("plugins/movies", "in the way");
        let failed = [("movies".to_owned(), Some(DomainErrorCode::IoError))];
        assert_eq!(setup.apply().await, failed);
        assert_eq!(setup.installed().await, ["movies@1.0.0"]);
        assert_eq!(setup.apply().await, [("movies".to_owned(), None)]);
        assert_eq!(setup.installed().await, ["movies@2.0.0"]);
    });
}

/// A confirmation writes `source.json` first. When it stops there, no package was installed, and nothing may be done
/// in its name.
#[test]
fn forgets_a_confirmation_that_stopped_before_the_package_arrived() {
    let setup = setup();
    let source = r#"{"repository":"fdash","keepData":false}"#;
    let file = "plugins/.pending/movies/source.json";
    setup.folder.write(file, source);
    assert_eq!(run(setup.apply()), []);
    assert_eq!(setup.folder.names("plugins/.pending"), [""; 0]);
}

const MOVING: &str = r#"{"version":"2.0.0","upgrade":true}"#;

/// `movies` 1.0.0, an upgrade to 2.0.0 from a repository, and a start that failed at it without a way back: the old
/// version is only in `previous/`.
async fn with_the_old_version_aside() -> Setup {
    let setup = setup();
    setup.install("movies", "1.0.0").await;
    let upload = downloaded(plugin("movies", "2.0.0"), "movies", "2.0.0");
    let staged = setup.manager.stage_install(upload).await.unwrap();
    setup.manager.commit(&staged.token, false).await.unwrap();
    let files = &setup.folder;
    files.write("plugins/.pending/movies/moving.json", MOVING);
    let previous = files.file("plugins/.pending/movies/previous");
    fs::rename(files.file("plugins/movies"), previous).unwrap();
    setup
}

#[test]
fn dropping_a_change_puts_the_only_copy_of_the_old_version_back() {
    run(async {
        let setup = with_the_old_version_aside().await;
        setup.manager.cancel_pending("movies").await.unwrap();
        assert_eq!(setup.installed().await, ["movies@1.0.0"]);
        assert_eq!(setup.folder.names("plugins/.pending"), [""; 0]);
        assert_eq!(setup.apply().await, []);

        let setup = with_the_old_version_aside().await;
        setup.confirm("movies", "3.0.0").await;
        assert_eq!(setup.installed().await, ["movies@1.0.0"]);
        assert_eq!(setup.apply().await, [("movies".to_owned(), None)]);
        assert_eq!(setup.installed().await, ["movies@3.0.0"]);
    });
}

/// Cancelling and staging another change drop the old one by the same steps; here the core stops after each.
#[test]
fn a_stop_while_a_change_is_dropped_leaves_the_change_or_nothing_of_it() {
    for step in 0..=6 {
        run(async {
            let setup = with_the_old_version_aside().await;
            let files = &setup.folder;
            let at = |name: &str| files.file(&format!("plugins/.pending/movies/{name}"));
            if step >= 1 {
                fs::rename(at("previous"), files.file("plugins/movies")).unwrap();
            }
            if step >= 2 {
                fs::remove_file(at("moving.json")).unwrap();
            }
            if step >= 3 {
                fs::rename(at("package"), at("dropped")).unwrap();
            }
            if step >= 4 {
                fs::remove_file(at("source.json")).unwrap();
            }
            if step >= 5 {
                fs::remove_dir_all(at("dropped")).unwrap();
            }
            if step >= 6 {
                // The empty folder of the next change, with the source and without its package.
                let source = r#"{"repository":"other","keepData":false}"#;
                files.write("plugins/.pending/movies/source.json", source);
            }
            let applied = setup.manager.apply_pending().await;
            if step < 3 {
                let [AppliedPluginChange { change, error, .. }] = &*applied else {
                    panic!("step {step}: {applied:?}");
                };
                assert_eq!(error, &None, "step {step}");
                assert_eq!(change.repository.as_deref(), Some("fdash"));
                assert_eq!(setup.installed().await, ["movies@2.0.0"]);
            } else {
                assert_eq!(applied, [], "step {step}");
                assert_eq!(setup.installed().await, ["movies@1.0.0"]);
                assert_eq!(files.names("plugins/.pending"), [""; 0]);
            }
        });
    }
}

#[test]
fn refuses_another_change_while_one_is_in_place_and_not_finished() {
    let setup = setup();
    run(async {
        setup.install("movies", "1.0.0").await;
        let upload = downloaded(plugin("movies", "2.0.0"), "movies", "2.0.0");
        let staged = setup.manager.stage_install(upload).await.unwrap();
        let other = setup.stage("movies", "3.0.0").await;
        setup.manager.commit(&staged.token, false).await.unwrap();
        // Staged packages do not outlive a start; this one is confirmed right after it.
        let kept = setup.folder.file("kept");
        let staging = setup.folder.file("plugins/.staging");
        fs::rename(&staging, &kept).unwrap();
        setup.manager.apply_pending().await;
        fs::rename(&kept, &staging).unwrap();

        let refusals = [
            setup
                .manager
                .stage_install(plugin("movies", "3.0.0"))
                .await
                .map(drop),
            setup.manager.commit(&other.token, false).await.map(drop),
            setup.manager.stage_remove("movies", false).await.map(drop),
        ];
        for refusal in refusals {
            let error = refusal.unwrap_err();
            assert_eq!(error.code, DomainErrorCode::Conflict);
            let reason = error.details.unwrap();
            let reason = reason.get("reason").unwrap().as_text().unwrap();
            assert_eq!(reason.to_string_lossy(), "restartFirst");
        }
        // The next start still knows where it came from.
        let applied = setup.manager.apply_pending().await;
        assert_eq!(applied[0].change.repository.as_deref(), Some("fdash"));
        setup.manager.finish_applied("movies").await.unwrap();
        setup.manager.stage_remove("movies", false).await.unwrap();
    });
}

#[test]
fn a_package_in_place_of_which_nothing_can_be_read_can_only_be_removed() {
    for (file, content) in [("moving.json", "{"), ("source.json", "[]")] {
        let setup = setup();
        run(async {
            setup.install("movies", "2.0.0").await;
            let folder = "plugins/.pending/movies";
            setup.folder.write(&format!("{folder}/moving.json"), MOVING);
            setup.folder.write(&format!("{folder}/{file}"), content);
            let held = async || {
                let applied = setup.manager.apply_pending().await;
                let [
                    AppliedPluginChange {
                        error, is_in_place, ..
                    },
                ] = &*applied
                else {
                    panic!("{file}: {applied:?}");
                };
                assert!(error.is_some() && *is_in_place, "{file}");
            };
            held().await;
            let update = setup.manager.stage_install(plugin("movies", "3.0.0")).await;
            assert_eq!(code(update), DomainErrorCode::Conflict);
            // A removal that is cancelled does not let it run.
            setup.manager.stage_remove("movies", false).await.unwrap();
            setup.manager.cancel_pending("movies").await.unwrap();
            held().await;
            setup.manager.stage_remove("movies", false).await.unwrap();
            assert_eq!(setup.apply().await, [("movies".to_owned(), None)]);
            assert_eq!(setup.installed().await, [""; 0]);
        });
        assert_eq!(setup.folder.names("plugins/.pending"), [""; 0]);
    }
}

/// A folder with an open file cannot be moved on Windows, so the change stays as it was.
#[cfg(windows)]
#[test]
fn a_file_held_open_keeps_the_change_that_should_be_dropped() {
    use std::os::windows::fs::OpenOptionsExt as _;
    let open_alone = |setup: &Setup, file: &str| {
        let file = setup
            .folder
            .file(&format!("plugins/.pending/movies/{file}"));
        fs::File::options()
            .read(true)
            .share_mode(0)
            .open(file)
            .unwrap()
    };
    for file in ["package/manifest.json", "previous/1.0.0/manifest.json"] {
        run(async {
            let setup = with_the_old_version_aside().await;
            let held = open_alone(&setup, file);
            let cancelled = setup.manager.cancel_pending("movies").await;
            assert_eq!(code(cancelled), DomainErrorCode::IoError, "{file}");
            let other = setup.stage("movies", "3.0.0").await;
            let replaced = setup.manager.commit(&other.token, false).await;
            assert_eq!(code(replaced), DomainErrorCode::IoError, "{file}");
            drop(held);
            assert_eq!(setup.pending().await, [("movies".to_owned(), false)]);
            setup.manager.cancel_pending("movies").await.unwrap();
            assert_eq!(setup.pending().await, []);
            assert_eq!(setup.installed().await, ["movies@1.0.0"]);
            assert_eq!(setup.apply().await, []);
        });
    }
}

/// On Windows an open file cannot be removed.
#[cfg(windows)]
#[test]
fn a_file_held_open_in_the_version_before_does_not_undo_an_upgrade() {
    use std::os::windows::fs::OpenOptionsExt as _;
    let setup = setup();
    run(async {
        setup.install("movies", "1.0.0").await;
        setup.confirm("movies", "2.0.0").await;
        let applied = setup.manager.apply_pending().await;
        assert_eq!(applied[0].error, None);
        let previous = "plugins/.pending/movies/previous/1.0.0/manifest.json";
        let previous = setup.folder.file(previous);
        let held = fs::File::options().read(true).share_mode(0).open(previous);
        let finished = setup.manager.finish_applied("movies").await;
        assert_eq!(code(finished), DomainErrorCode::IoError);
        // The change is over all the same; only its files wait for a start that can remove them.
        assert_eq!(setup.apply().await, []);
        assert_eq!(setup.installed().await, ["movies@2.0.0"]);
        assert_eq!(setup.folder.names("plugins/.pending"), ["movies"]);
        drop(held.unwrap());
        assert_eq!(setup.apply().await, []);
    });
    assert_eq!(setup.folder.names("plugins/.pending"), [""; 0]);
}

#[test]
fn cancels_a_change_and_refuses_built_in_ids_unknown_plugins_and_the_installed_version() {
    let setup = setup();
    run(async {
        let manager = &setup.manager;
        let builtin = manager.stage_install(plugin("checksum", "9.0.0")).await;
        assert_eq!(code(builtin), DomainErrorCode::Conflict);
        let builtin = manager.stage_remove("checksum", false).await;
        assert_eq!(code(builtin), DomainErrorCode::Conflict);
        let unknown = manager.stage_remove("nothing", false).await;
        assert_eq!(code(unknown), DomainErrorCode::NotFound);

        setup.confirm("movies", "1.0.0").await;
        manager.cancel_pending("movies").await.unwrap();
        assert_eq!(setup.pending().await, []);
        let again = manager.cancel_pending("movies").await;
        assert_eq!(code(again), DomainErrorCode::NotFound);

        setup.install("movies", "1.0.0").await;
        let same = manager.stage_install(plugin("movies", "1.0.0")).await;
        assert_eq!(code(same), DomainErrorCode::Conflict);
    });
}

#[test]
fn refuses_invalid_packages_and_leaves_nothing_staged() {
    let setup = setup();
    let top = |content: &str| entry("manifest.json", content);
    let cases = [
        vec![],
        vec![entry("README.md", "no manifest")],
        vec![top("{ not json")],
        vec![top(&manifest("Bad Id", "1.0.0"))],
        vec![top(&manifest_with("movies", "1.0.0", r#""api":"^9.0.0""#))],
        vec![top(&manifest_with(
            "movies",
            "1.0.0",
            r#""api":"^0.1.0","entry":{"server":"server.js"}"#,
        ))],
        vec![entry("../manifest.json", &manifest("movies", "1.0.0"))],
    ];
    for entries in cases {
        let refused = run(setup.manager.stage_install(package(&entries)));
        assert_eq!(
            code(refused),
            DomainErrorCode::ValidationError,
            "{entries:?}"
        );
    }
    assert_eq!(setup.folder.names("plugins/.staging"), [""; 0]);
}

#[test]
fn a_package_is_judged_by_its_content_and_not_by_its_name() {
    let setup = setup();
    for name in ["movies.zip", "movies", "movies.txt"] {
        let upload = PluginPackageUpload {
            file_name: name.to_owned(),
            ..plugin("movies", "1.0.0")
        };
        let staged = run(setup.manager.stage_install(upload)).unwrap();
        assert_eq!(staged.plugin_id, "movies", "{name}");
    }
    let upload = PluginPackageUpload {
        file_name: "movies.fdplug".to_owned(),
        size_bytes: None,
        data: byte_source(b"no zip".to_vec()),
        origin: None,
    };
    let refused = run(setup.manager.stage_install(upload));
    assert_eq!(code(refused), DomainErrorCode::ValidationError);
}

/// The component as if it had been built for another version of the same length.
fn component_for(api_version: &str) -> Vec<u8> {
    let (built, other) = (format!("@{PLUGIN_API_VERSION}"), format!("@{api_version}"));
    let mut component = COMPONENT.to_vec();
    let named = COMPONENT.windows(built.len()).enumerate();
    for (at, _) in named.filter(|(_, bytes)| *bytes == built.as_bytes()) {
        let place = component.iter_mut().skip(at);
        place.zip(other.bytes()).for_each(|(old, new)| *old = new);
    }
    component
}

/// What the host would refuse at the start of the plugin is refused before it is installed, whatever the manifest
/// promises, also for a line of versions that JavaScript plugins may still use.
#[test]
fn refuses_a_component_that_could_not_start_here() {
    let stage = |api_versions: &[&str], component: Vec<u8>| {
        let clock = Arc::new(FakeClock::new(1_000));
        let setup = setup_for(api_versions, PLUGIN_PACKAGE_LIMITS, clock);
        let fields = r#""api":">=0.5.0 <0.8.0","entry":{"server":"p.wasm","runtime":"wasm"}"#;
        let upload = package(&[
            entry("manifest.json", &manifest_with("rust", "1.0.0", fields)),
            file("p.wasm", component),
        ]);
        let staged = run(setup.manager.stage_install(upload));
        staged
            .map(|staged| staged.plugin_id)
            .map_err(|error| error.message)
    };
    let accepted = Ok("rust".to_owned());
    assert_eq!(stage(&["0.6.0", "0.5.0"], component_for("0.6.0")), accepted);
    assert_eq!(stage(&["0.6.3"], component_for("0.6.0")), accepted);
    for (api_versions, component, reason) in [
        (&["0.6.0", "0.5.0"][..], component_for("0.5.0"), "/kv@0.5.0"),
        (&["0.6.0"], component_for("0.6.1"), "/kv@0.6.1"),
        (&["0.7.0", "0.6.0"], component_for("0.6.0"), "/kv@0.6.0"),
        (
            &["0.6.0"],
            b"\0asm\x0d\0\x01\0".to_vec(),
            "must export fdash:plugin/lifecycle",
        ),
        // A core module, and no WebAssembly.
        (
            &["0.6.0"],
            b"\0asm\x01\0\0\0".to_vec(),
            "is not a WebAssembly component",
        ),
        (
            &["0.6.0"],
            b"export {}".to_vec(),
            "is not a WebAssembly component",
        ),
        (
            &["0.6.0"],
            COMPONENT[..COMPONENT.len() / 2].to_vec(),
            "is not a WebAssembly component",
        ),
    ] {
        let refused = stage(api_versions, component).unwrap_err();
        assert!(
            refused.starts_with("The plugin cannot run on this fdash: ")
                && refused.contains(reason),
            "{refused}"
        );
    }
}

#[test]
fn refuses_a_package_over_the_size_limit_while_it_arrives() {
    let setup = setup_with(PluginPackageLimits {
        max_package_bytes: 100,
        ..PLUGIN_PACKAGE_LIMITS
    });
    let unknown_size = PluginPackageUpload {
        size_bytes: None,
        ..plugin("movies", "1.0.0")
    };
    for upload in [unknown_size, plugin("movies", "1.0.0")] {
        let error = run(setup.manager.stage_install(upload)).unwrap_err();
        assert_eq!(error.code, DomainErrorCode::ValidationError);
        assert_eq!(error.message, "A plugin package may have at most 100 bytes");
    }
}

#[test]
fn an_upload_that_breaks_off_leaves_nothing_staged() {
    let setup = setup();
    let lost = DomainError::new(DomainErrorCode::IoError, "connection lost");
    let upload = PluginPackageUpload {
        file_name: "plugin.zip".to_owned(),
        size_bytes: None,
        data: stream::iter([Ok("PK".into()), Err(lost)]).boxed(),
        origin: None,
    };
    let error = run(setup.manager.stage_install(upload)).unwrap_err();
    assert_eq!(error.code, DomainErrorCode::IoError);
    assert_eq!(error.message, "The package could not be stored");
    assert_eq!(setup.folder.names("plugins/.staging"), [""; 0]);
}

/// The package of a plugin as a repository offers it under this name and version.
fn downloaded(upload: PluginPackageUpload, id: &str, version: &str) -> PluginPackageUpload {
    PluginPackageUpload {
        origin: Some(PackageOrigin {
            repository: "fdash".to_owned(),
            plugin_id: id.to_owned(),
            version: version.to_owned(),
            replaces_same_version: false,
        }),
        ..upload
    }
}

#[test]
fn remembers_where_a_package_came_from_and_whether_its_data_stays() {
    let setup = setup();
    run(async {
        let upload = downloaded(plugin("movies", "1.0.0"), "movies", "1.0.0");
        let staged = setup.manager.stage_install(upload).await.unwrap();
        setup.manager.commit(&staged.token, true).await.unwrap();
        setup.confirm("other", "1.0.0").await;
        let pending = setup.manager.list_pending().await.unwrap().into_iter();
        let sources: Vec<_> = pending
            .map(|change| (change.repository, change.keep_data))
            .collect();
        assert_eq!(sources, [(Some("fdash".to_owned()), true), (None, false)]);
        let applied = setup.manager.apply_pending().await;
        assert_eq!(applied[0].change.repository.as_deref(), Some("fdash"));
    });
    assert_eq!(setup.folder.names("plugins/movies"), ["1.0.0"]);
}

#[test]
fn refuses_a_package_that_is_not_what_the_repository_names() {
    let setup = setup();
    for (id, version) in [("films", "1.0.0"), ("movies", "1.0.1")] {
        let upload = downloaded(plugin("movies", "1.0.0"), id, version);
        let error = run(setup.manager.stage_install(upload)).unwrap_err();
        assert_eq!(error.code, DomainErrorCode::ValidationError);
        assert!(error.message.contains("movies 1.0.0"), "{}", error.message);
    }
    assert_eq!(setup.folder.names("plugins/.staging"), [""; 0]);
}

#[test]
fn a_download_that_fails_says_why() {
    let setup = setup();
    let why = DomainError::new(DomainErrorCode::ValidationError, "wrong checksum");
    let upload = PluginPackageUpload {
        data: stream::iter([Ok("PK".into()), Err(why.clone())]).boxed(),
        ..downloaded(plugin("movies", "1.0.0"), "movies", "1.0.0")
    };
    assert_eq!(run(setup.manager.stage_install(upload)), Err(why));
    assert_eq!(setup.folder.names("plugins/.staging"), [""; 0]);
}

#[test]
fn says_when_the_installed_version_is_newer_and_replaces_the_same_one_only_from_elsewhere() {
    let setup = setup();
    run(async {
        setup.install("movies", "1.10.0").await;
        assert!(setup.stage("movies", "1.9.0").await.is_downgrade);
        assert!(setup.stage("movies", "1.10.0-beta.1").await.is_downgrade);
        assert!(!setup.stage("movies", "1.11.0").await.is_downgrade);
        let mut same = downloaded(plugin("movies", "1.10.0"), "movies", "1.10.0");
        if let Some(origin) = &mut same.origin {
            origin.replaces_same_version = true;
        }
        let staged = setup.manager.stage_install(same).await.unwrap();
        assert!(!staged.is_downgrade);
        setup.manager.commit(&staged.token, false).await.unwrap();
        assert_eq!(setup.apply().await, [("movies".to_owned(), None)]);
        assert_eq!(setup.installed().await, ["movies@1.10.0"]);
    });
}

#[test]
fn deletes_the_data_folder_of_one_plugin() {
    let setup = setup();
    for id in ["movies", "other"] {
        let file = format!("plugin-data/{id}/settings.json");
        setup.folder.write(&file, "{}");
    }
    run(setup.manager.delete_data("movies")).unwrap();
    run(setup.manager.delete_data("movies")).unwrap();
    assert_eq!(setup.folder.names("plugin-data"), ["other"]);
    let refused = run(setup.manager.delete_data("../plugin-data"));
    assert_eq!(code(refused), DomainErrorCode::NotFound);
}

#[test]
fn forgets_a_staged_package_that_expired_or_was_never_confirmed_before_a_restart() {
    let clock = Arc::new(FakeClock::new(1_000));
    let setup = setup_at(PLUGIN_PACKAGE_LIMITS, Arc::<FakeClock>::clone(&clock));
    run(async {
        let staged = setup.stage("movies", "1.0.0").await;
        clock.advance(30 * 60_000 + 1);
        let late = setup.manager.commit(&staged.token, false).await;
        assert_eq!(code(late), DomainErrorCode::NotFound);
        // The next upload discards it.
        let other = setup.stage("other", "1.0.0").await;
        assert_eq!(setup.folder.names("plugins/.staging"), [&*other.token]);
        setup.apply().await;
        for token in [&*other.token, "../../plugins", ""] {
            let gone = setup.manager.commit(token, false).await;
            assert_eq!(code(gone), DomainErrorCode::NotFound, "{token}");
        }
    });
}

/// The second confirmation is held up after it has read the staged package, until the first has ended or
/// is seen to wait for it.
#[test]
fn of_two_confirmations_at_once_one_stages_the_package_and_one_finds_nothing() {
    let clock = Arc::new(HoldingClock::default());
    let setup = setup_at(PLUGIN_PACKAGE_LIMITS, Arc::<HoldingClock>::clone(&clock));
    let staged = run(setup.stage("movies", "1.0.0"));
    let (come, has_come) = mpsc::channel();
    let (release, released) = mpsc::channel();
    *clock.hold.lock().unwrap() = Some((come, released));
    let confirm = || run(setup.manager.commit(&staged.token, false)).map(|pending| pending.change);
    let mut confirmed = std::thread::scope(|scope| {
        let held = scope.spawn(confirm);
        has_come.recv().unwrap();
        let (ended, has_ended) = mpsc::channel::<()>();
        let other = scope.spawn(move || {
            let confirmed = confirm();
            drop(ended);
            confirmed
        });
        // Only a wrong order ends it before this limit; the right one is right without waiting.
        let _ended = has_ended.recv_timeout(Duration::from_millis(100));
        drop(release);
        [held, other].map(|thread| thread.join().unwrap().map_err(|error| error.code))
    });
    confirmed.sort_by_key(Result::is_err);
    assert_eq!(
        confirmed,
        [Ok(install("1.0.0")), Err(DomainErrorCode::NotFound)]
    );
    assert_eq!(run(setup.pending()), [("movies".to_owned(), false)]);
}

#[test]
fn keeps_a_change_that_cannot_be_applied_and_reports_it() {
    let setup = setup();
    run(async {
        setup.confirm("movies", "1.0.0").await;
        // A file where the plugin's folder must go makes the install fail.
        setup.folder.write("plugins/movies", "in the way");
        let failed = [("movies".to_owned(), Some(DomainErrorCode::IoError))];
        assert_eq!(setup.apply().await, failed);
        assert_eq!(setup.pending().await, [("movies".to_owned(), false)]);
    });
    assert_eq!(setup.folder.read("plugins/movies"), "in the way");
}
