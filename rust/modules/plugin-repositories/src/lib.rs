//! Plugin repositories (ADR-0047): their indexes, what they offer this fdash, and downloads from them. A module of the
//! core (ADR-0056): the server alone knows it, by [`MODULE`].

mod api;
mod io;
mod rules;
mod wire;

#[cfg(test)]
mod tests;

use std::sync::Arc;

use fdash_core_api::modules::{CoreModule, ModuleParts, ModuleProcess, ModuleRoute};

use crate::io::{
    FETCHER_ARGUMENT, JsonPluginIndexStore, ProcessRepositoryClient, TEST_REPOSITORY_VARIABLE,
    TestRepository, run_fetcher_process,
};
use crate::rules::{PluginRepositories, PluginRepositoriesDeps, RepositoryDeps, RepositorySource};

/// Stands in stored state beside each plugin that came from it.
const STANDARD_ID: &str = "fdash";
const STANDARD_URL: &str =
    "https://raw.githubusercontent.com/fdash-app/plugins/HEAD/fdash-plugins.json";

pub static MODULE: CoreModule = CoreModule {
    name: "plugin-repositories",
    process: Some(ModuleProcess {
        argument: FETCHER_ARGUMENT,
        run: run_fetcher_process,
    }),
    connect,
};

/// The standard repository alone, until users can add others.
fn connect(parts: ModuleParts<'_>) -> Result<Vec<ModuleRoute>, String> {
    let ModuleParts {
        state_dir,
        executable,
        variable,
        launcher,
        access,
        clock,
        logger,
        plugins,
        packages,
        offer,
    } = parts;
    let test_repository = variable(TEST_REPOSITORY_VARIABLE).map(TestRepository::at);
    let test_repository = test_repository.transpose()?;
    if let Some(test) = &test_repository {
        let message = "The plugin repository is the one of a test";
        logger.warn(message, [("url", test.url.as_str().into())]);
    }
    let (url, test_origin) = test_repository.map_or_else(
        || (STANDARD_URL.to_owned(), None),
        |test| (test.url, Some(test.origin)),
    );
    let executable = executable.to_owned();
    let client =
        ProcessRepositoryClient::new(launcher, executable, Arc::clone(&logger), test_origin);
    let repositories = PluginRepositories::new(PluginRepositoriesDeps {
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
    });
    Ok(api::routes(RepositoryDeps {
        access,
        plugins,
        packages,
        repositories,
    }))
}
