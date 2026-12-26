//! The plugin repositories of this fdash: what was read of them last, and reading them again.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_application::plugins::PluginHostOffer;
use fdash_application::ports::{ByteSource, Clock, Logger, error_field};
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::StreamExt as _;
use tokio::sync::{OnceCell, Semaphore};

use super::{
    IndexAnswer, IndexVersion, OfferedVersion, PluginIndexStore, PluginRepositoryClient,
    RepositoryProblem, StoredIndex,
};

/// An index younger than this is not read again unless the user asks for it.
const FRESH_MS: i64 = 60 * 60 * 1000;
/// Downloads at once. More wait.
const MAX_DOWNLOADS: usize = 2;

/// A repository fdash knows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RepositorySource {
    pub(crate) id: String,
    /// The full link of its index.
    pub(crate) url: String,
    /// The one of fdash.
    pub(crate) is_standard: bool,
}

/// A repository and what is known of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RepositoryState {
    pub(crate) source: RepositorySource,
    pub(crate) stored: Option<StoredIndex>,
    /// Why it could not be read the last time.
    pub(crate) problem: Option<RepositoryProblem>,
}

#[derive(Debug, Clone)]
pub(crate) struct PluginRepositoriesDeps {
    /// In the order they are shown; each id once.
    pub(crate) sources: Vec<RepositorySource>,
    pub(crate) client: Arc<dyn PluginRepositoryClient>,
    pub(crate) store: Arc<dyn PluginIndexStore>,
    pub(crate) clock: Arc<dyn Clock>,
    pub(crate) logger: Arc<dyn Logger>,
    /// What a plugin may need here.
    pub(crate) offer: PluginHostOffer,
}

/// The plugin repositories (ADR-0047). It asks a repository only when `refresh` or `download` is called, which
/// only a user does: nothing here runs at the start or on a timer.
#[derive(Debug)]
pub(crate) struct PluginRepositories {
    deps: PluginRepositoriesDeps,
    /// Read from the store at the first use.
    loaded: OnceCell<()>,
    known: Mutex<Known>,
    /// Held while an index is read, so two pages opened at once ask once.
    reading: tokio::sync::Mutex<()>,
    downloads: Arc<Semaphore>,
}

#[derive(Debug, Default)]
struct Known {
    /// By repository id.
    stored: HashMap<String, StoredIndex>,
    problems: HashMap<String, RepositoryProblem>,
}

impl PluginRepositories {
    pub(crate) fn new(deps: PluginRepositoriesDeps) -> Self {
        Self {
            deps,
            loaded: OnceCell::new(),
            known: Mutex::default(),
            reading: tokio::sync::Mutex::default(),
            downloads: Arc::new(Semaphore::new(MAX_DOWNLOADS)),
        }
    }

    pub(crate) fn offer(&self) -> &PluginHostOffer {
        &self.deps.offer
    }

    pub(crate) async fn list(&self) -> Vec<RepositoryState> {
        self.load().await;
        let sources = self.deps.sources.iter();
        sources.map(|source| self.state(source)).collect()
    }

    /// Reads the index again, unless `only_if_old` and it was read within the last hour. A repository that
    /// cannot be read keeps the index it had and says why in `problem`.
    pub(crate) async fn refresh(
        &self,
        id: &str,
        only_if_old: bool,
    ) -> Result<RepositoryState, DomainError> {
        let source = self.source(id)?;
        self.load().await;
        let _turn = self.reading.lock().await;
        let stored = self.state(source).stored;
        if only_if_old && stored.as_ref().is_some_and(|stored| self.is_fresh(stored)) {
            return Ok(self.state(source));
        }
        let etag = stored.as_ref().and_then(|stored| stored.etag.as_deref());
        let answer = self.deps.client.read_index(&source.url, etag).await;
        let read = match (answer, stored) {
            (Ok(IndexAnswer::Read { index, etag }), _) => Ok((index, etag)),
            (Ok(IndexAnswer::Unchanged), Some(stored)) => Ok((stored.index, stored.etag)),
            // Nobody asked for a comparison.
            (Ok(IndexAnswer::Unchanged), None) => Err(RepositoryProblem::InvalidIndex),
            (Err(problem), _) => Err(problem),
        };
        match read {
            Ok((index, etag)) => {
                let stored = StoredIndex {
                    repository: source.id.clone(),
                    url: source.url.clone(),
                    etag,
                    read_at: self.deps.clock.now(),
                    index,
                };
                self.keep(stored).await;
            }
            Err(problem) => {
                let fields = [
                    ("repository", id.into()),
                    ("problem", problem.as_str().into()),
                ];
                let logger = &self.deps.logger;
                logger.warn("A plugin repository could not be read", fields);
                self.known().problems.insert(id.to_owned(), problem);
            }
        }
        Ok(self.state(source))
    }

    /// The version of a plugin as the index known now offers it. `NOT_FOUND` when it does not.
    pub(crate) async fn version(
        &self,
        id: &str,
        plugin_id: &str,
        version: &str,
    ) -> Result<OfferedVersion, DomainError> {
        let source = self.source(id)?;
        self.load().await;
        let index = self.state(source).stored.map(|stored| stored.index);
        let plugins = index.iter().flat_map(|index| &index.plugins);
        let mut plugins = plugins.filter(|plugin| plugin.id == plugin_id);
        let mut versions = plugins
            .next()
            .into_iter()
            .flat_map(|plugin| &plugin.versions);
        let found = versions.find(|known| known.version() == version);
        match found {
            Some(IndexVersion::Offered(offered)) => Ok(offered.clone()),
            Some(IndexVersion::Withdrawn { .. }) | None => {
                let message = format!("The repository does not offer {plugin_id} {version}");
                let error = DomainError::new(DomainErrorCode::NotFound, message);
                Err(error.with_details([("pluginId", plugin_id.into())]))
            }
        }
    }

    /// The bytes of a package. They hold a place among the downloads until they are dropped.
    pub(crate) async fn download(
        &self,
        version: &OfferedVersion,
    ) -> Result<ByteSource, DomainError> {
        let place = Arc::clone(&self.downloads).acquire_owned().await;
        let bytes = self.deps.client.download(&version.package).await;
        let bytes = bytes.map_err(RepositoryProblem::into_error)?;
        Ok(bytes
            .inspect(move |_| {
                let _held = &place;
            })
            .boxed())
    }

    fn source(&self, id: &str) -> Result<&RepositorySource, DomainError> {
        let mut sources = self.deps.sources.iter();
        sources.find(|source| source.id == id).ok_or_else(|| {
            let message = format!("No plugin repository '{id}'");
            DomainError::new(DomainErrorCode::NotFound, message)
        })
    }

    fn is_fresh(&self, stored: &StoredIndex) -> bool {
        // A clock that was put back makes an index old, never fresh for good.
        let age = self.deps.clock.now().saturating_sub(stored.read_at);
        (0..FRESH_MS).contains(&age)
    }

    fn state(&self, source: &RepositorySource) -> RepositoryState {
        let known = self.known();
        RepositoryState {
            source: source.clone(),
            stored: known.stored.get(&source.id).cloned(),
            problem: known.problems.get(&source.id).copied(),
        }
    }

    async fn load(&self) {
        let load = async || {
            let stored = self.deps.store.load().await.into_iter().filter(|stored| {
                // What was read from another address says nothing about this one.
                let mut sources = self.deps.sources.iter();
                sources.any(|source| source.id == stored.repository && source.url == stored.url)
            });
            let stored = stored.map(|stored| (stored.repository.clone(), stored));
            self.known().stored.extend(stored);
        };
        self.loaded.get_or_init(load).await;
    }

    async fn keep(&self, stored: StoredIndex) {
        let all: Vec<_> = {
            let mut known = self.known();
            known.problems.remove(&stored.repository);
            known.stored.insert(stored.repository.clone(), stored);
            let sources = self.deps.sources.iter();
            sources
                .filter_map(|source| known.stored.get(&source.id).cloned())
                .collect()
        };
        if let Err(error) = self.deps.store.save(all).await {
            // It is read again after the next start.
            let fields = [("error", error_field(&error))];
            let logger = &self.deps.logger;
            logger.warn("The index of a plugin repository could not be kept", fields);
        }
    }

    fn known(&self) -> MutexGuard<'_, Known> {
        self.known.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
