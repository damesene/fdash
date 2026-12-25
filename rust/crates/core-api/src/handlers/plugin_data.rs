//! What a plugin stored for the user, for the plugin's pages (ADR-0046).

use fdash_application::use_cases::PageStoreRequest;
use fdash_contracts::{
    PluginDataEntry, PluginDataKeyQuery, PluginDataKeys, PluginDataKeysQuery, PluginIdParams,
    SetPluginDataRequest,
};
use fdash_domain::DomainError;
use fdash_json::{Json, WireText};

use super::Handled;
use crate::dispatch::{Context, Input, Reply};

async fn ask(
    api: &Context,
    mut input: Input,
    request: PageStoreRequest,
) -> Result<Option<Json>, DomainError> {
    let id = input.params::<PluginIdParams>()?.id;
    let data = &api.use_cases.use_plugin_data;
    data.execute(input.caller()?, &id, request).await
}

pub(super) async fn get(api: &Context, mut input: Input) -> Handled {
    let PluginDataKeyQuery { key } = input.query()?;
    let value = ask(api, input, PageStoreRequest::Get { key }).await?;
    Ok(Reply::new(PluginDataEntry { value }))
}

pub(super) async fn set(api: &Context, mut input: Input) -> Handled {
    let SetPluginDataRequest { key, value } = input.body()?;
    ask(api, input, PageStoreRequest::Set { key, value }).await?;
    Ok(Reply::empty())
}

pub(super) async fn delete(api: &Context, mut input: Input) -> Handled {
    let PluginDataKeyQuery { key } = input.query()?;
    ask(api, input, PageStoreRequest::Delete { key }).await?;
    Ok(Reply::empty())
}

pub(super) async fn list(api: &Context, mut input: Input) -> Handled {
    let PluginDataKeysQuery { prefix } = input.query()?;
    let keys = ask(api, input, PageStoreRequest::List { prefix }).await?;
    let keys = match keys {
        Some(Json::List(keys)) => keys,
        _ => Vec::new(),
    };
    let texts = keys.into_iter().filter_map(|key| match key {
        Json::Text(key) => Some(key),
        _ => None,
    });
    let keys: Vec<WireText> = texts.collect();
    Ok(Reply::new(PluginDataKeys { keys }))
}
