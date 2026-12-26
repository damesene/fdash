//! Plugin repositories played by the test.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, MutexGuard};

use async_trait::async_trait;
use fdash_application::plugins::{PluginAdmin, PluginHostOffer};
use fdash_application::ports::{ByteSource, byte_source};
use fdash_application::testing::TestCore;
use fdash_domain::DomainError;

use crate::rules::{
    IndexAnswer, IndexPackage, IndexVersion, IndexedPlugin, OfferedVersion, PluginIndex,
    PluginIndexStore, PluginRepositories, PluginRepositoriesDeps, PluginRepositoryClient,
    RepositoryDeps, RepositoryProblem, RepositorySource, StoredIndex,
};

/// The link of the repository `fdash` of the tests.
pub(crate) const TEST_REPOSITORY_URL: &str = "https://plugins.example/index.json";

/// What the use cases get from a core of the tests, with one repository, `fdash`; plugins may need the API 0.6 and the
/// capability `tasks`.
pub(crate) fn repository_deps(
    core: &TestCore,
    plugins: Arc<dyn PluginAdmin>,
    client: Arc<FakeRepositoryClient>,
    store: Arc<InMemoryPluginIndexStore>,
) -> RepositoryDeps {
    let repositories = PluginRepositories::new(PluginRepositoriesDeps {
        sources: vec![RepositorySource {
            id: "fdash".to_owned(),
            url: TEST_REPOSITORY_URL.to_owned(),
            is_standard: true,
        }],
        client,
        store,
        clock: core.clock.clone(),
        logger: core.logger.clone(),
        offer: PluginHostOffer {
            api_versions: vec!["0.6.0".to_owned()],
            capabilities: vec!["tasks".to_owned()],
        },
    });
    RepositoryDeps {
        access: core.access.clone(),
        plugins,
        packages: core.packages.clone(),
        repositories,
    }
}

fn lock<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value.lock().unwrap()
}

/// An index with these plugins.
pub(crate) fn plugin_index(plugins: Vec<IndexedPlugin>) -> PluginIndex {
    PluginIndex {
        name: "Test plugins".into(),
        homepage: None,
        plugins,
        skipped: Vec::new(),
    }
}

pub(crate) fn indexed_plugin(id: &str, versions: Vec<IndexVersion>) -> IndexedPlugin {
    IndexedPlugin {
        id: id.to_owned(),
        name: id.into(),
        description: None,
        versions,
    }
}

/// A version whose package is one byte long.
pub(crate) fn offered_version(version: &str, api: &str) -> IndexVersion {
    IndexVersion::Offered(OfferedVersion {
        version: version.to_owned(),
        published: None,
        api: api.to_owned(),
        requires: Vec::new(),
        notes: None,
        package: IndexPackage {
            url: format!("https://plugins.example/{version}.fdplug")
                .as_str()
                .into(),
            size: 1,
            sha256: "0".repeat(64),
        },
    })
}

pub(crate) fn withdrawn_version(version: &str, reason: &str) -> IndexVersion {
    IndexVersion::Withdrawn {
        version: version.to_owned(),
        reason: reason.into(),
    }
}

/// Answers what the test put in, one after another, and records what it was asked. Without an answer nobody is
/// there.
#[derive(Debug, Default)]
pub(crate) struct FakeRepositoryClient {
    pub(crate) answers: Mutex<VecDeque<Result<IndexAnswer, RepositoryProblem>>>,
    /// The link and the `ETag` of each request for an index.
    pub(crate) asked: Mutex<Vec<(String, Option<String>)>>,
    /// Why no package can be had; without it each has one byte.
    pub(crate) no_package: Mutex<Option<RepositoryProblem>>,
    pub(crate) downloaded: Mutex<Vec<String>>,
}

impl FakeRepositoryClient {
    pub(crate) fn answer(&self, answer: Result<IndexAnswer, RepositoryProblem>) {
        lock(&self.answers).push_back(answer);
    }
}

#[async_trait]
impl PluginRepositoryClient for FakeRepositoryClient {
    async fn read_index(
        &self,
        url: &str,
        etag: Option<&str>,
    ) -> Result<IndexAnswer, RepositoryProblem> {
        lock(&self.asked).push((url.to_owned(), etag.map(str::to_owned)));
        let answer = lock(&self.answers).pop_front();
        answer.unwrap_or(Err(RepositoryProblem::Unreachable))
    }

    async fn download(&self, package: &IndexPackage) -> Result<ByteSource, RepositoryProblem> {
        let problem = *lock(&self.no_package);
        lock(&self.downloaded).push(package.url.to_string_lossy().into_owned());
        problem.map_or_else(|| Ok(byte_source("x")), Err)
    }
}

/// Keeps indexes in memory.
#[derive(Debug, Default)]
pub(crate) struct InMemoryPluginIndexStore(pub(crate) Mutex<Vec<StoredIndex>>);

impl InMemoryPluginIndexStore {
    /// The index of the repository `fdash` of `TestCore`, read at the time 0.
    pub(crate) fn seed(&self, index: PluginIndex) {
        *lock(&self.0) = vec![StoredIndex {
            repository: "fdash".to_owned(),
            url: TEST_REPOSITORY_URL.to_owned(),
            etag: Some("\"1\"".to_owned()),
            read_at: 0,
            index,
        }];
    }
}

#[async_trait]
impl PluginIndexStore for InMemoryPluginIndexStore {
    async fn load(&self) -> Vec<StoredIndex> {
        lock(&self.0).clone()
    }

    async fn save(&self, indexes: Vec<StoredIndex>) -> Result<(), DomainError> {
        *lock(&self.0) = indexes;
        Ok(())
    }
}
