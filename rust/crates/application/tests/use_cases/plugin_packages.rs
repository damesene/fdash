//! Installing, upgrading and removing plugins; what the next start does with pending changes is in
//! `plugins/manager.rs`.

use std::sync::Arc;

use fdash_application::CoreEvent;
use fdash_application::plugins::{
    PluginFileAccess, PluginManifestInfo, PluginPendingChange, PluginPermissions,
};
use fdash_application::ports::{
    PluginChangeEffect, PluginPackageUpload, StagedPluginPackage, byte_source,
};
use fdash_application::testing::{
    FixedAccessPolicy, InMemoryPluginPackageManager, TestCore, discovered, test_manifest,
};
use fdash_application::use_cases::{PluginChange, UseCaseDeps};
use fdash_domain::{DomainError, DomainErrorCode, PluginSource, PluginStatus};

use super::plugin_core::{PluginCore, builtin, code};

fn movies() -> PluginManifestInfo {
    PluginManifestInfo {
        permissions: PluginPermissions {
            fs: PluginFileAccess::Read,
            network: vec!["api.example.org".to_owned()],
        },
        ..test_manifest("movies")
    }
}

/// The built-in `checksum` and the installed `tagger`; uploads of `movies` and of `tagger` 2.0.0.
fn setup_with(change: impl FnOnce(&mut UseCaseDeps)) -> PluginCore {
    let mut packages = InMemoryPluginPackageManager::default();
    packages.builtin.insert("checksum".to_owned());
    let installed = packages.installed.get_mut().unwrap();
    installed.insert("tagger".to_owned(), "1.0.0".to_owned());
    let tagger = PluginManifestInfo {
        version: "2.0.0".to_owned(),
        ..test_manifest("tagger")
    };
    let uploads = [("movies", movies()), ("tagger-2", tagger)];
    packages.packages = uploads.map(|(name, info)| (name.to_owned(), info)).into();
    let mut core = TestCore::new(FixedAccessPolicy::allow());
    core.packages = Arc::new(packages);
    let known = [
        builtin(test_manifest("checksum")),
        discovered(test_manifest("tagger"), PluginSource::Installed),
    ];
    PluginCore::with(core, known, change)
}

fn setup() -> PluginCore {
    setup_with(|_| {})
}

impl PluginCore {
    fn stage(&self, file_name: &str) -> Result<StagedPluginPackage, DomainError> {
        let upload = PluginPackageUpload {
            file_name: file_name.to_owned(),
            size_bytes: None,
            data: byte_source("PK"),
            origin: None,
        };
        let stage = &self.use_cases.stage_plugin_install;
        self.run(stage.execute(&self.owner, upload))
    }

    fn confirm(&self, token: &str) -> Result<PluginChange, DomainError> {
        let confirm = &self.use_cases.confirm_plugin_install;
        self.run(confirm.execute(&self.owner, token, false))
    }

    fn remove(&self, plugin_id: &str) -> Result<PluginChange, DomainError> {
        let remove = &self.use_cases.remove_plugin;
        self.run(remove.execute(&self.owner, plugin_id, false))
    }

    fn cancel_change(&self, plugin_id: &str) -> Result<(), DomainError> {
        let cancel = &self.use_cases.cancel_plugin_change;
        self.run(cancel.execute(&self.owner, plugin_id))
    }

    /// The ids of the listed plugins and whether a restart is required.
    fn listed(&self) -> (Vec<String>, bool) {
        let listed = self.run(self.use_cases.list_plugins.execute(&self.owner));
        let listed = listed.unwrap();
        let plugins = listed.plugins.iter();
        let ids = plugins.map(|view| view.plugin.id.as_str().to_owned());
        (ids.collect(), listed.restart_required)
    }
}

fn version(version: &str) -> String {
    version.to_owned()
}

#[test]
fn stages_a_package_shows_what_it_asks_for_and_lists_it_after_the_confirmation() {
    let test = setup();
    let staged = test.stage("movies").unwrap();
    assert_eq!(
        (staged.plugin_id.as_str(), &*staged.version),
        ("movies", "1.0.0")
    );
    assert_eq!(staged.permissions, movies().permissions);
    assert_eq!(staged.upgrade_from, None);
    // Nothing is listed before the owner confirms.
    assert_eq!(test.listed().0, ["checksum", "tagger"]);
    let confirmed = test.confirm(&staged.token).unwrap();
    assert_eq!(confirmed.effective, PluginChangeEffect::AfterRestart);
    let view = &confirmed.plugin;
    assert_eq!(view.plugin.id.as_str(), "movies");
    assert_eq!(view.plugin.status, PluginStatus::Disabled);
    let version = version("1.0.0");
    assert_eq!(view.pending, Some(PluginPendingChange::Install { version }));
    assert!(test.listed().1);
    assert_eq!(test.core.events.events.all(), [CoreEvent::PluginsChanged]);
    // A staged token is used once, and the plugin cannot run before the restart.
    let again = test.confirm(&staged.token);
    assert_eq!(code(&again), Some(DomainErrorCode::NotFound));
    let enable = &test.use_cases.enable_plugin;
    let enabled = test.run(enable.execute(&test.owner, "movies"));
    assert_eq!(code(&enabled), Some(DomainErrorCode::Conflict));
}

#[test]
fn stages_an_upgrade_while_the_old_version_keeps_running() {
    let test = setup();
    let staged = test.stage("tagger-2").unwrap();
    assert_eq!(staged.upgrade_from.as_deref(), Some("1.0.0"));
    let view = test.confirm(&staged.token).unwrap().plugin;
    assert_eq!(view.plugin.version, "1.0.0");
    assert_eq!(view.plugin.status, PluginStatus::Enabled);
    let version = version("2.0.0");
    assert_eq!(view.pending, Some(PluginPendingChange::Upgrade { version }));
}

#[test]
fn stages_a_removal_cancels_it_and_keeps_built_in_plugins() {
    let test = setup();
    let view = test.remove("tagger").unwrap().plugin;
    assert_eq!(view.pending, Some(PluginPendingChange::Remove));
    assert_eq!(view.plugin.status, PluginStatus::Enabled);
    assert!(test.core.plugin_hosts.stopped.is_empty());
    test.cancel_change("tagger").unwrap();
    assert!(!test.listed().1);
    let builtin = test.remove("checksum");
    assert_eq!(code(&builtin), Some(DomainErrorCode::Conflict));
    let nothing = test.cancel_change("tagger");
    assert_eq!(code(&nothing), Some(DomainErrorCode::NotFound));
}

#[test]
fn is_unsupported_without_a_package_manager() {
    let test = setup_with(|deps| deps.packages = None);
    let staged = test.stage("movies");
    assert_eq!(code(&staged), Some(DomainErrorCode::Unsupported));
}
