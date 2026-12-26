//! Plugin repositories and downloads from them (ADR-0047).

use std::sync::Arc;

use fdash_contracts::{
    DownloadPluginRequest, ListPluginRepositoriesResponse, PluginRepositoryParams,
    RefreshPluginRepositoryRequest, RefreshPluginRepositoryRequestWhen, RouteName,
};
use fdash_core_api::modules::{Handled, Input, ModuleRoute, Reply, staged_to_dto};

use super::dto::repository_to_dto;
use crate::rules::{
    DownloadPlugin, ListPluginRepositories, RefreshPluginRepository, RepositoryDeps,
};

pub(crate) fn routes(deps: RepositoryDeps) -> Vec<ModuleRoute> {
    let deps = Arc::new(deps);
    let shown = ListPluginRepositories(Arc::clone(&deps));
    let refreshed = RefreshPluginRepository(Arc::clone(&deps));
    let downloaded = DownloadPlugin(deps);
    vec![
        ModuleRoute::new(RouteName::ListPluginRepositories, move |input| {
            list(shown.clone(), input)
        }),
        ModuleRoute::new(RouteName::RefreshPluginRepository, move |input| {
            refresh(refreshed.clone(), input)
        }),
        ModuleRoute::new(RouteName::DownloadPlugin, move |input| {
            download(downloaded.clone(), input)
        }),
    ]
}

async fn list(repositories: ListPluginRepositories, input: Input) -> Handled {
    let listed = repositories.execute(input.caller()?).await?;
    Ok(Reply::new(ListPluginRepositoriesResponse {
        repositories: listed.iter().map(repository_to_dto).collect(),
    }))
}

async fn refresh(repositories: RefreshPluginRepository, mut input: Input) -> Handled {
    let request: RefreshPluginRepositoryRequest = input.body()?;
    let only_if_old = request.when == RefreshPluginRepositoryRequestWhen::IfOld;
    let id = input.params::<PluginRepositoryParams>()?.id;
    let refreshed = repositories.execute(input.caller()?, &id, only_if_old);
    Ok(Reply::new(repository_to_dto(&refreshed.await?)))
}

async fn download(packages: DownloadPlugin, mut input: Input) -> Handled {
    let DownloadPluginRequest { plugin_id, version } = input.body()?;
    let id = input.params::<PluginRepositoryParams>()?.id;
    let staged = packages.execute(input.caller()?, &id, &plugin_id, &version);
    Ok(Reply::new(staged_to_dto(&staged.await?)))
}
