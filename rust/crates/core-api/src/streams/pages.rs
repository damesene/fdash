//! Counterpart of `apps/server/src/transport/http/routes/plugin-page-routes.ts`: the files of plugin
//! pages and the content that capability tokens read (brief 8.7).

use fdash_contracts::{CapabilityQuery, PluginAssetParams};
use fdash_domain::DomainError;

use super::content_answer::{ContentOptions, answer_content};
use super::content_headers::{Disposition, plugin_asset_type};
use super::failed;
use super::request::StreamRequest;
use super::response::{ResponseBody, StreamResponse};
use super::security_headers::{CAPABILITY_CONTENT_HEADERS, PLUGIN_ASSET_HEADERS};
use super::started_source::started;
use crate::dispatch::Context;

/// The URL names the version, so the file never changes under it.
const ASSET_CACHE: &str = "public, max-age=31536000, immutable";

/// `GET /plugins/:id/:version/assets/*`: a file of a plugin page.
pub(super) async fn plugin_asset(api: &Context, request: StreamRequest) -> StreamResponse {
    let answer = asset(api, request).await;
    let answer = answer.unwrap_or_else(|error| failed(api, &error));
    answer.with_all(PLUGIN_ASSET_HEADERS)
}

async fn asset(api: &Context, request: StreamRequest) -> Result<StreamResponse, DomainError> {
    let head = request.head;
    let (mut input, _) = request.prepared(api).await?;
    let PluginAssetParams { id, version, rest } = input.params()?;
    let file = rest.to_string_lossy();
    let assets = &api.use_cases.read_plugin_asset;
    let asset = assets
        .execute(input.caller()?, &id, &version, &file)
        .await?;
    let body = if head {
        ResponseBody::Empty
    } else {
        ResponseBody::Stream(started(asset.data).await?)
    };
    Ok(StreamResponse::new(200, body)
        .with("content-type", plugin_asset_type(&file))
        .with("content-length", asset.size.to_string())
        .with("cache-control", ASSET_CACHE))
}

/// `GET /fs/cap`: content a plugin page reads with a capability token.
pub(super) async fn capability_content(api: &Context, request: StreamRequest) -> StreamResponse {
    let options = ContentOptions::new(
        &request.meta,
        request.head,
        Disposition::Inline,
        CAPABILITY_CONTENT_HEADERS,
    );
    let token = async {
        let (mut input, _) = request.prepared(api).await?;
        Ok::<_, DomainError>(input.query::<CapabilityQuery>()?.token)
    };
    let token = match token.await {
        Ok(token) => token,
        Err(error) => return failed(api, &error).with_all(CAPABILITY_CONTENT_HEADERS),
    };
    let files = &api.use_cases.read_content_by_capability;
    let choose = |size| options.choose(size);
    let content = files.execute(&token, &choose).await;
    answer_content(api, &options, content).await
}
