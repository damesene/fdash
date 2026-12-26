//! The routes whose bodies are raw bytes (F-19, ADR-0014), without a type of an HTTP library.

mod content_answer;
mod content_headers;
mod downloads;
mod http_range;
mod json_lines;
mod listing_parts;
mod pages;
mod renditions;
mod request;
mod response;
mod security_headers;
mod started_source;
mod text_scans;
mod upload_attempts;
mod uploads;

use std::future::ready;
use std::sync::Arc;

use fdash_contracts::RouteName;
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::FutureExt as _;
use futures_util::future::BoxFuture;

pub use http_range::{RequestedRange, parse_range};
pub use request::StreamRequest;
pub use response::{ResponseBody, ResponseHeaders, StreamResponse, status_of};
pub use security_headers::APP_HEADERS;

use crate::dispatch::{Context, guarded};

/// Whether the bodies of the route `name` are raw bytes (`STREAM_ROUTE_NAMES`).
pub(crate) fn is_stream_route(name: RouteName) -> bool {
    matches!(
        name,
        RouteName::Content
            | RouteName::CapabilityContent
            | RouteName::PluginAsset
            | RouteName::RenditionContent
            | RouteName::ListDirectoryParts
            | RouteName::TextLines
            | RouteName::TextMatches
            | RouteName::DownloadJob
            | RouteName::Upload
            | RouteName::SendUploadFile
            | RouteName::InstallPlugin
    )
}

/// Serves a stream route: every answer names the API and the build, failures have the error body of the
/// contracts.
pub(crate) async fn respond(api: &Arc<Context>, request: StreamRequest) -> StreamResponse {
    let answered: BoxFuture<'_, StreamResponse> = match request.route.route.name {
        RouteName::Content => content_answer::content(api, request).boxed(),
        RouteName::CapabilityContent => pages::capability_content(api, request).boxed(),
        RouteName::PluginAsset => pages::plugin_asset(api, request).boxed(),
        RouteName::RenditionContent => renditions::rendition(api, request).boxed(),
        RouteName::ListDirectoryParts => listing_parts::listing_parts(api, request).boxed(),
        RouteName::TextLines => text_scans::text_lines(api, request).boxed(),
        RouteName::TextMatches => text_scans::text_matches(api, request).boxed(),
        RouteName::DownloadJob => downloads::download(api, request).boxed(),
        RouteName::Upload => uploads::upload(api, request).boxed(),
        RouteName::SendUploadFile => uploads::upload_job_file(api, request).boxed(),
        RouteName::InstallPlugin => uploads::plugin_package(api, request).boxed(),
        name => {
            let message = format!("The route {} answers without a stream", name.as_str());
            let error = DomainError::new(DomainErrorCode::Unsupported, message);
            ready(failed(api, &error)).boxed()
        }
    };
    let answer = guarded(api.logger(), answered.map(Ok)).await;
    let answer = answer.unwrap_or_else(|error| failed(api, &error));
    answer.with_versions(&api.version)
}

fn failed(api: &Context, error: &DomainError) -> StreamResponse {
    StreamResponse::error(&api.errors.body(error))
}
