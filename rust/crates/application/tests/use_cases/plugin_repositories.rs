//! Plugin repositories: when they are asked, what they offer, and a plugin downloaded from one.

use std::sync::Arc;

use fdash_application::plugins::PluginManifestInfo;
use fdash_application::ports::{IndexAnswer, RepositoryProblem, StagedPluginPackage};
use fdash_application::repositories::PluginIndex;
use fdash_application::testing::{
    FixedAccessPolicy, InMemoryPluginPackageManager, TEST_REPOSITORY_URL, TestCore, discovered,
    indexed_plugin, offered_version, plugin_index, test_manifest, withdrawn_version,
};
use fdash_application::use_cases::RepositoryListing;
use fdash_domain::{DomainError, DomainErrorCode, PluginSource};

use super::plugin_core::{PluginCore, builtin, code};

const HOUR_MS: i64 = 60 * 60 * 1000;

fn index() -> PluginIndex {
    let tidy = vec![
        offered_version("3.0.0", "^0.7.0"),
        withdrawn_version("2.1.0", "It loses files"),
        offered_version("2.0.0", "^0.6.0"),
        offered_version("1.0.0", "^0.6.0"),
    ];
    let checksum = vec![offered_version("9.0.0", "^0.6.0")];
    plugin_index(vec![
        indexed_plugin("tidy", tidy),
        indexed_plugin("checksum", checksum),
    ])
}

fn read(index: PluginIndex, etag: &str) -> IndexAnswer {
    let etag = Some(etag.to_owned());
    IndexAnswer::Read { index, etag }
}

fn version_of(id: &str, version: &str) -> PluginManifestInfo {
    PluginManifestInfo {
        version: version.to_owned(),
        ..test_manifest(id)
    }
}

/// The built-in `checksum` and an uploaded `tidy` 1.0.0.
fn setup() -> PluginCore {
    let mut packages = InMemoryPluginPackageManager::default();
    let installed = packages.installed.get_mut().unwrap();
    installed.insert("tidy".to_owned(), "1.0.0".to_owned());
    packages.packages = [
        ("tidy-1.0.0.fdplug", version_of("tidy", "1.0.0")),
        // Another plugin than the index says.
        ("tidy-2.0.0.fdplug", version_of("other", "2.0.0")),
    ]
    .map(|(name, manifest)| (name.to_owned(), manifest))
    .into();
    let mut core = TestCore::new(FixedAccessPolicy::allow());
    core.packages = Arc::new(packages);
    let known = [
        builtin(test_manifest("checksum")),
        discovered(version_of("tidy", "1.0.0"), PluginSource::Installed),
    ];
    PluginCore::with(core, known, |_| {})
}

impl PluginCore {
    fn repository(&self) -> RepositoryListing {
        let list = &self.use_cases.list_plugin_repositories;
        let mut listed = self.run(list.execute(&self.owner)).unwrap();
        assert_eq!(listed.len(), 1);
        listed.remove(0)
    }

    fn refresh(&self, only_if_old: bool) -> RepositoryListing {
        let refresh = &self.use_cases.refresh_plugin_repository;
        let refreshed = refresh.execute(&self.owner, "fdash", only_if_old);
        self.run(refreshed).unwrap()
    }

    fn download(&self, id: &str, version: &str) -> Result<StagedPluginPackage, DomainError> {
        let download = &self.use_cases.download_plugin;
        self.run(download.execute(&self.owner, "fdash", id, version))
    }
}

#[test]
fn showing_the_repositories_asks_nobody() {
    let test = setup();
    let shown = test.repository();
    assert!(shown.state.source.is_standard);
    assert_eq!((shown.state.stored, shown.state.problem), (None, None));
    assert_eq!(shown.plugins, []);
    assert!(test.core.repository_client.asked.lock().unwrap().is_empty());
}

#[test]
fn an_index_is_read_again_after_an_hour_or_when_the_user_asks() {
    let test = setup();
    let client = &test.core.repository_client;
    client.answer(Ok(read(index(), "one")));
    assert_eq!(test.refresh(true).plugins.len(), 1);
    test.core.clock.advance(HOUR_MS - 1);
    test.refresh(true);
    assert_eq!(client.asked.lock().unwrap().len(), 1);
    client.answer(Ok(IndexAnswer::Unchanged));
    test.core.clock.advance(1);
    let confirmed = test.refresh(true).state.stored.unwrap();
    assert_eq!(confirmed.index, index());
    client.answer(Ok(read(plugin_index(Vec::new()), "two")));
    assert_eq!(test.refresh(false).plugins, []);
    let asked = |etag: Option<&str>| (TEST_REPOSITORY_URL.to_owned(), etag.map(str::to_owned));
    let expected = [asked(None), asked(Some("one")), asked(Some("one"))];
    assert_eq!(*client.asked.lock().unwrap(), expected);
}

#[test]
fn a_repository_that_cannot_be_read_keeps_what_it_had_and_says_why() {
    let test = setup();
    let client = &test.core.repository_client;
    client.answer(Err(RepositoryProblem::NotAvailable));
    let refused = test.refresh(true);
    assert_eq!(refused.state.problem, Some(RepositoryProblem::NotAvailable));
    assert_eq!(refused.plugins, []);
    client.answer(Ok(read(index(), "one")));
    assert_eq!(test.refresh(true).state.problem, None);
    client.answer(Err(RepositoryProblem::Unreachable));
    let offline = test.refresh(false);
    assert_eq!(offline.state.problem, Some(RepositoryProblem::Unreachable));
    assert_eq!(offline.plugins.len(), 1);
    // Kept for the next start.
    assert_eq!(test.core.index_store.0.lock().unwrap().len(), 1);
}

#[test]
fn an_index_from_another_address_is_not_used() {
    let test = setup();
    test.core.index_store.seed(index());
    let store = &test.core.index_store.0;
    store.lock().unwrap()[0].url = "https://elsewhere.example/index.json".to_owned();
    assert_eq!(test.repository().state.stored, None);
}

#[test]
fn offers_what_fits_and_no_builtin_plugin() {
    let test = setup();
    test.core.index_store.seed(index());
    let shown = test.repository();
    let ids: Vec<_> = shown
        .plugins
        .iter()
        .map(|offer| &*offer.plugin.id)
        .collect();
    assert_eq!(ids, ["tidy"]);
    let offer = &shown.plugins[0];
    assert_eq!(offer.offered.as_deref(), Some("2.0.0"));
    // The installed one was uploaded, so nothing here is an update of it.
    assert_eq!(offer.update, None);
}

#[test]
fn a_download_is_staged_as_an_upload_is() {
    let test = setup();
    test.core.index_store.seed(index());
    let staged = test.download("tidy", "1.0.0").unwrap();
    assert!(staged.is_other_source, "the installed one was uploaded");
    let confirm = &test.use_cases.confirm_plugin_install;
    let confirmed = test.run(confirm.execute(&test.owner, &staged.token, true));
    assert!(confirmed.unwrap().plugin.pending.is_some());
}

#[test]
fn a_package_that_is_another_plugin_than_the_index_says_is_refused() {
    let test = setup();
    test.core.index_store.seed(index());
    let refused = test.download("tidy", "2.0.0");
    assert_eq!(code(&refused), Some(DomainErrorCode::ValidationError));
}

#[test]
fn only_what_is_offered_and_fits_is_downloaded() {
    let test = setup();
    test.core.index_store.seed(index());
    for (id, version, expected) in [
        ("tidy", "3.0.0", DomainErrorCode::Conflict),
        ("tidy", "2.1.0", DomainErrorCode::NotFound),
        ("tidy", "4.0.0", DomainErrorCode::NotFound),
        ("nobody", "1.0.0", DomainErrorCode::NotFound),
        ("checksum", "9.0.0", DomainErrorCode::NotFound),
    ] {
        let refused = test.download(id, version);
        assert_eq!(code(&refused), Some(expected), "{id} {version}");
    }
    let downloaded = &test.core.repository_client.downloaded;
    assert!(downloaded.lock().unwrap().is_empty());
}

#[test]
fn a_failed_download_says_why() {
    let test = setup();
    test.core.index_store.seed(index());
    let problem = RepositoryProblem::WrongChecksum;
    *test.core.repository_client.no_package.lock().unwrap() = Some(problem);
    let refused = test.download("tidy", "1.0.0").unwrap_err();
    assert_eq!(refused, problem.into_error());
}

#[test]
fn an_unknown_repository_is_not_found() {
    let test = setup();
    let refresh = &test.use_cases.refresh_plugin_repository;
    let refused = test.run(refresh.execute(&test.owner, "other", true));
    assert_eq!(code(&refused), Some(DomainErrorCode::NotFound));
}
