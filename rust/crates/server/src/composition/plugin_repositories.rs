//! The plugin repositories of this fdash (ADR-0047).

use std::path::Path;
use std::sync::Arc;

use fdash_adapters::repositories::ProcessRepositoryClient;
use fdash_adapters::server::JsonPluginIndexStore;
use fdash_application::plugins::PluginHostOffer;
use fdash_application::ports::{Clock, Logger, ProcessLauncher};
use fdash_application::repositories::{
    PluginRepositories, PluginRepositoriesDeps, RepositorySource,
};

use crate::environment::TestRepository;

/// Stands in stored state beside each plugin that came from it.
const STANDARD_ID: &str = "fdash";
const STANDARD_URL: &str =
    "https://raw.githubusercontent.com/fdash-app/plugins/HEAD/fdash-plugins.json";

pub(super) struct RepositoryParts<'start> {
    pub(super) state_dir: &'start Path,
    /// This executable, which also is the process that asks a repository.
    pub(super) executable: String,
    pub(super) launcher: Arc<dyn ProcessLauncher>,
    pub(super) clock: Arc<dyn Clock>,
    pub(super) logger: Arc<dyn Logger>,
    pub(super) offer: PluginHostOffer,
    pub(super) test_repository: Option<TestRepository>,
}

/// The standard repository alone, until users can add others.
pub(super) fn plugin_repositories(parts: RepositoryParts<'_>) -> PluginRepositories {
    let RepositoryParts {
        state_dir,
        executable,
        launcher,
        clock,
        logger,
        offer,
        test_repository,
    } = parts;
    if let Some(test) = &test_repository {
        let message = "The plugin repository is the one of a test";
        logger.warn(message, [("url", test.url.as_str().into())]);
    }
    let (url, test_origin) = test_repository.map_or_else(
        || (STANDARD_URL.to_owned(), None),
        |test| (test.url, Some(test.origin)),
    );
    let client =
        ProcessRepositoryClient::new(launcher, executable, Arc::clone(&logger), test_origin);
    PluginRepositories::new(PluginRepositoriesDeps {
        sources: vec![RepositorySource {
            id: STANDARD_ID.to_owned(),
            url,
            is_standard: true,
        }],
        client: Arc::new(client),
        store: Arc::new(JsonPluginIndexStore::new(state_dir, Arc::clone(&logger))),
        clock,
        logger,
        offer,
    })
}
