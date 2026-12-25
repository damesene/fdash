//! Plugin repositories and downloads from them (ADR-0047).

use fdash_contracts::{
    DownloadPluginRequest, ListPluginRepositoriesResponse, PluginRepositoryParams,
    RefreshPluginRepositoryRequest, RefreshPluginRepositoryRequestWhen,
};

use super::Handled;
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::{repository_to_dto, staged_to_dto};

pub(super) async fn list(api: &Context, input: Input) -> Handled {
    let repositories = &api.use_cases.list_plugin_repositories;
    let listed = repositories.execute(input.caller()?).await?;
    Ok(Reply::new(ListPluginRepositoriesResponse {
        repositories: listed.iter().map(repository_to_dto).collect(),
    }))
}

pub(super) async fn refresh(api: &Context, mut input: Input) -> Handled {
    let request: RefreshPluginRepositoryRequest = input.body()?;
    let only_if_old = request.when == RefreshPluginRepositoryRequestWhen::IfOld;
    let id = input.params::<PluginRepositoryParams>()?.id;
    let repositories = &api.use_cases.refresh_plugin_repository;
    let refreshed = repositories.execute(input.caller()?, &id, only_if_old);
    Ok(Reply::new(repository_to_dto(&refreshed.await?)))
}

pub(super) async fn download(api: &Context, mut input: Input) -> Handled {
    let DownloadPluginRequest { plugin_id, version } = input.body()?;
    let id = input.params::<PluginRepositoryParams>()?.id;
    let packages = &api.use_cases.download_plugin;
    let staged = packages.execute(input.caller()?, &id, &plugin_id, &version);
    Ok(Reply::new(staged_to_dto(&staged.await?)))
}
