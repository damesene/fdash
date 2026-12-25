//! Plugin repositories played by the test.

use std::collections::VecDeque;
use std::sync::Mutex;

use async_trait::async_trait;
use fdash_domain::DomainError;

use super::recording::lock;
use crate::ports::{
    ByteSource, IndexAnswer, PluginIndexStore, PluginRepositoryClient, RepositoryProblem,
    StoredIndex, byte_source,
};
use crate::repositories::{IndexPackage, IndexVersion, IndexedPlugin, OfferedVersion, PluginIndex};

/// The link of the repository `fdash` of `TestCore`.
pub const TEST_REPOSITORY_URL: &str = "https://plugins.example/index.json";

/// An index with these plugins.
pub fn plugin_index(plugins: Vec<IndexedPlugin>) -> PluginIndex {
    PluginIndex {
        name: "Test plugins".into(),
        homepage: None,
        plugins,
        skipped: Vec::new(),
    }
}

pub fn indexed_plugin(id: &str, versions: Vec<IndexVersion>) -> IndexedPlugin {
    IndexedPlugin {
        id: id.to_owned(),
        name: id.into(),
        description: None,
        versions,
    }
}

/// A version whose package is one byte long.
pub fn offered_version(version: &str, api: &str) -> IndexVersion {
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

pub fn withdrawn_version(version: &str, reason: &str) -> IndexVersion {
    IndexVersion::Withdrawn {
        version: version.to_owned(),
        reason: reason.into(),
    }
}

/// Answers what the test put in, one after another, and records what it was asked. Without an answer nobody is
/// there.
#[derive(Debug, Default)]
pub struct FakeRepositoryClient {
    pub answers: Mutex<VecDeque<Result<IndexAnswer, RepositoryProblem>>>,
    /// The link and the `ETag` of each request for an index.
    pub asked: Mutex<Vec<(String, Option<String>)>>,
    /// Why no package can be had; without it each has one byte.
    pub no_package: Mutex<Option<RepositoryProblem>>,
    pub downloaded: Mutex<Vec<String>>,
}

impl FakeRepositoryClient {
    pub fn answer(&self, answer: Result<IndexAnswer, RepositoryProblem>) {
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
pub struct InMemoryPluginIndexStore(pub Mutex<Vec<StoredIndex>>);

impl InMemoryPluginIndexStore {
    /// The index of the repository `fdash` of `TestCore`, read at the time 0.
    pub fn seed(&self, index: PluginIndex) {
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
