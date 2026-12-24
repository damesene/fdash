//! Counterpart of `apps/server/src/transport/http/routes/rendition-routes.ts` and
//! `http/rendition-headers.ts`.

use fdash_application::ports::CancelSource;
use fdash_contracts::RenditionContentQuery;
use fdash_domain::{DomainError, DomainErrorCode, RenditionFormat};

use super::failed;
use super::request::StreamRequest;
use super::response::{ResponseBody, StreamResponse};
use super::security_headers::RENDITION_HEADERS;
use super::started_source::started;
use crate::dispatch::Context;

/// `GET /fs/rendition?token=` (ADR-0034): a rendition from the cache, or made now by its plugin. A client
/// that goes away before its turn drops the render.
pub(super) async fn rendition(api: &Context, request: StreamRequest) -> StreamResponse {
    let answer = image(api, request).await;
    let answer = answer.unwrap_or_else(|error| {
        let answer = failed(api, &error);
        // A failure that will not change (no rendition for this file) may be remembered briefly.
        if error.code == DomainErrorCode::Unsupported {
            return answer.with("cache-control", "private, max-age=300");
        }
        answer
    });
    answer.with_all(RENDITION_HEADERS)
}

async fn image(api: &Context, request: StreamRequest) -> Result<StreamResponse, DomainError> {
    let head = request.head;
    let (mut input, _) = request.prepared(api).await?;
    let token = input.query::<RenditionContentQuery>()?.token;
    // The request is dropped when its browser goes away.
    let gone = CancelSource::new();
    let _gone = gone.cancel_on_drop();
    let renditions = &api.use_cases.read_rendition;
    let token = token.to_string_lossy();
    let rendition = renditions.execute(&token, Some(gone.signal())).await?;
    let body = if head {
        ResponseBody::Empty
    } else {
        ResponseBody::Stream(started(rendition.bytes).await?)
    };
    let content_type = match rendition.info.format {
        RenditionFormat::Webp => "image/webp",
        RenditionFormat::Jpeg => "image/jpeg",
        RenditionFormat::Png => "image/png",
    };
    // The browser keeps it until its token expires: the token names the file's size and time, the
    // plugin's version and the size, so the image under one URL never changes. `private` keeps it out of
    // shared caches.
    let cache = format!("private, max-age={}, immutable", rendition.max_age_seconds);
    let size = rendition.info.size;
    let size = format!("{}x{}", size.width, size.height);
    Ok(StreamResponse::new(200, body)
        .with("content-type", content_type)
        .with("cache-control", cache)
        .with("x-fdash-rendition-size", size))
}
