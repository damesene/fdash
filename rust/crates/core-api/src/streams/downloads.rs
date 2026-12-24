//! Counterpart of `apps/server/src/transport/http/routes/download-job-routes.ts`.

use fdash_contracts::IdParams;
use fdash_domain::DomainError;

use super::content_headers::{Disposition, content_disposition};
use super::failed;
use super::request::StreamRequest;
use super::response::{ResponseBody, StreamResponse};
use super::security_headers::CONTENT_HEADERS;
use super::started_source::started;
use crate::dispatch::Context;
use crate::handlers::job_id;

/// `GET /jobs/:id/download` (ADR-0033): starts a download job and streams the file its plugin writes, as
/// an attachment, without a length (it is not known before the end). The response waits for the first
/// bytes, so a job that fails before them is answered with its error; a failure later ends the response
/// short. The browser going away, also while the job waits for a worker, drops the bytes, which cancels
/// the job.
pub(super) async fn download(api: &Context, request: StreamRequest) -> StreamResponse {
    let answer = file(api, request).await;
    let answer = answer.unwrap_or_else(|error| failed(api, &error));
    answer.with_all(CONTENT_HEADERS)
}

async fn file(api: &Context, request: StreamRequest) -> Result<StreamResponse, DomainError> {
    let (mut input, _) = request.prepared(api).await?;
    let id = job_id(&input.params::<IdParams>()?.id)?;
    let downloads = &api.use_cases.open_download;
    let file = downloads.execute(input.caller()?, &id).await?;
    let name = file.file_name.to_string();
    let body = ResponseBody::Stream(started(file.bytes).await?);
    Ok(StreamResponse::new(200, body)
        .with("content-type", file.mime)
        .with(
            "content-disposition",
            content_disposition(Disposition::Attachment, &name),
        )
        .with("cache-control", "no-store"))
}
