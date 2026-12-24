//! Counterpart of `packages/core-api/src/streams` and of the stream routes of
//! `apps/server/src/transport` (`http/routes`, `fetch/fetch-stream-routes.ts`): the routes whose bodies
//! are raw bytes (F-19, ADR-0014), without a type of an HTTP library.

mod content_answer;
mod content_headers;
mod downloads;
mod http_range;
mod pages;
mod renditions;
mod request;
mod response;
mod security_headers;
mod started_source;
mod upload_attempts;
mod uploads;

use std::sync::Arc;

use fdash_contracts::RouteName;
use fdash_domain::{DomainError, DomainErrorCode};

pub use request::StreamRequest;
pub use response::{ResponseBody, ResponseHeaders, StreamResponse, status_of};
pub use security_headers::APP_HEADERS;

use crate::dispatch::{Context, guarded};

/// Serves a stream route: every answer names the API and the build, failures have the error body of the
/// contracts.
pub(crate) async fn respond(api: &Arc<Context>, request: StreamRequest) -> StreamResponse {
    let answered = async {
        Ok(match request.route.route.name {
            RouteName::Content => content_answer::content(api, request).await,
            RouteName::CapabilityContent => pages::capability_content(api, request).await,
            RouteName::PluginAsset => pages::plugin_asset(api, request).await,
            RouteName::RenditionContent => renditions::rendition(api, request).await,
            RouteName::DownloadJob => downloads::download(api, request).await,
            RouteName::Upload => uploads::upload(api, request).await,
            RouteName::SendUploadFile => uploads::upload_job_file(api, request).await,
            RouteName::InstallPlugin => uploads::plugin_package(api, request).await,
            name => {
                let message = format!("The route {} answers without a stream", name.as_str());
                failed(
                    api,
                    &DomainError::new(DomainErrorCode::Unsupported, message),
                )
            }
        })
    };
    let answer = guarded(api.logger(), answered).await;
    let answer = answer.unwrap_or_else(|error| failed(api, &error));
    answer.with_versions(&api.version)
}

fn failed(api: &Context, error: &DomainError) -> StreamResponse {
    StreamResponse::error(&api.errors.body(error))
}
