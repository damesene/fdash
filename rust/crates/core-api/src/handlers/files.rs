//! Read access to files.

use std::future::{Ready, ready};

use fdash_application::ports::CancelSource;
use fdash_application::use_cases::{ListDirectoryOptions, MountProviderChoice};
use fdash_contracts::{
    GetRootQuery, ListDirectoryQuery, ListDirectoryQueryHidden, ListMountProvidersQuery,
    ListMountProvidersResponse, ListMountProvidersResponseOnEnterItem,
    ListMountProvidersResponseOpenAsItem, OpenMountBody, OpenMountResponse, ParsePathQuery,
    ParsePathResponse, StatQuery,
};
use fdash_domain::ProviderId;

use super::{Handled, name};
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::{path_from_query, to_entry_dto, to_listing_dto, to_root_dto};
use crate::wire::{from_path_dto, to_path_dto};

pub(super) async fn get_root(api: &Context, mut input: Input) -> Handled {
    let path = path_from_query(&input.query::<GetRootQuery>()?.path)?;
    let root = api.use_cases.get_root.execute(input.caller()?, &path);
    Ok(Reply::new(to_root_dto(&root.await?)))
}

pub(super) async fn list_mount_providers(api: &Context, mut input: Input) -> Handled {
    let source = path_from_query(&input.query::<ListMountProvidersQuery>()?.source)?;
    let providers = &api.use_cases.list_mount_providers;
    let found = providers.execute(input.caller()?, &source).await?;
    let on_enter = |choice: MountProviderChoice| ListMountProvidersResponseOnEnterItem {
        id: choice.id.to_string(),
        label: choice.label,
    };
    let open_as = |choice: MountProviderChoice| ListMountProvidersResponseOpenAsItem {
        id: choice.id.to_string(),
        label: choice.label,
    };
    Ok(Reply::new(ListMountProvidersResponse {
        on_enter: found.on_enter.into_iter().map(on_enter).collect(),
        open_as: found.open_as.into_iter().map(open_as).collect(),
    }))
}

pub(super) async fn open_mount(api: &Context, mut input: Input) -> Handled {
    let body: OpenMountBody = input.body()?;
    let source = from_path_dto(&body.source)?;
    let provider = body.provider_id.as_deref().map(ProviderId::parse);
    let provider = provider.transpose()?;
    let mounts = &api.use_cases.open_mount;
    let root = mounts.execute(input.caller()?, &source, provider.as_ref());
    let root = to_root_dto(&root.await?);
    Ok(Reply::new(OpenMountResponse { root }))
}

pub(super) async fn list_directory(api: &Context, mut input: Input) -> Handled {
    let query: ListDirectoryQuery = input.query()?;
    let path = path_from_query(&query.path)?;
    // The request is dropped when its browser goes away.
    let gone = CancelSource::new();
    let _gone = gone.cancel_on_drop();
    let options = ListDirectoryOptions {
        show_hidden: query.hidden == Some(ListDirectoryQueryHidden::True),
        cursor: query.cursor.map(|cursor| name(&cursor).into_owned()),
        // The contract allows digits only; more than the target holds means no limit.
        limit: query.limit.and_then(|limit| limit.parse().ok()),
        filter: query.filter.map(|filter| name(&filter).into_owned()),
        signal: Some(gone.signal()),
    };
    let listings = &api.use_cases.list_directory;
    let listing = listings.execute(input.caller()?, &path, options).await?;
    Ok(Reply::new(to_listing_dto(&path, &listing)))
}

pub(super) async fn stat(api: &Context, mut input: Input) -> Handled {
    let path = path_from_query(&input.query::<StatQuery>()?.path)?;
    let entry = api.use_cases.stat_entry.execute(input.caller()?, &path);
    Ok(Reply::new(to_entry_dto(&entry.await?)))
}

/// Syntax only: nothing is read, so there is no use case and no access check to make.
pub(super) fn parse_path(_: &Context, input: Input) -> Ready<Handled> {
    ready(parsed_path(input))
}

fn parsed_path(mut input: Input) -> Handled {
    let path = path_from_query(&input.query::<ParsePathQuery>()?.path)?;
    let path = to_path_dto(&path);
    Ok(Reply::new(ParsePathResponse { path }))
}
