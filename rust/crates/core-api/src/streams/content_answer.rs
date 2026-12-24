//! Counterpart of `apps/server/src/transport/shared/content-answer.ts` and `http/routes/file-routes.ts`.

use std::sync::atomic::{AtomicU64, Ordering};

use fdash_application::ports::RequestMeta;
use fdash_application::use_cases::{ContentRange, FileContent};
use fdash_contracts::{ContentQuery, ContentQueryDisposition};
use fdash_domain::{DomainError, DomainErrorCode};

use super::content_headers::{Disposition, content_disposition, http_date, inline_content_type};
use super::failed;
use super::http_range::{RequestedRange, parse_range};
use super::request::{StreamRequest, header};
use super::response::{ResponseBody, StreamResponse};
use super::security_headers::{CONTENT_HEADERS, HeaderSet};
use super::started_source::started;
use crate::dispatch::{Context, Input};
use crate::mapping::path_from_query;

/// What an answer with file content depends on besides the file.
pub(super) struct ContentOptions {
    /// The request's `Range` header.
    range: Option<String>,
    head: bool,
    disposition: Disposition,
    /// Security and sharing headers of every answer, errors included.
    headers: HeaderSet,
    /// The size of the file whose range cannot be answered.
    refused: AtomicU64,
}

impl ContentOptions {
    pub(super) fn new(
        meta: &RequestMeta,
        head: bool,
        disposition: Disposition,
        headers: HeaderSet,
    ) -> Self {
        Self {
            range: header(meta, "range"),
            head,
            disposition,
            headers,
            refused: AtomicU64::new(NONE),
        }
    }

    /// The part of a file of this size that the request asks for. The use case passes a refusal on, and
    /// [`answer_content`] knows it by the size kept here.
    pub(super) fn choose(&self, size: u64) -> Result<Option<ContentRange>, DomainError> {
        match parse_range(self.range.as_deref(), size) {
            RequestedRange::Whole => Ok(None),
            RequestedRange::Part(range) => Ok(Some(range)),
            RequestedRange::Unsatisfiable => {
                self.refused.store(size, Ordering::Relaxed);
                let message = "Range not satisfiable";
                Err(DomainError::new(DomainErrorCode::ValidationError, message))
            }
        }
    }
}

/// `GET /fs/content` (M1): the file is offered as an attachment unless the request says otherwise.
pub(super) async fn content(api: &Context, request: StreamRequest) -> StreamResponse {
    let (meta, head) = (request.meta.clone(), request.head);
    let asked = async {
        let (mut input, _) = request.prepared(api).await?;
        let query: ContentQuery = input.query()?;
        Ok::<_, DomainError>((input, path_from_query(&query.path)?, query.disposition))
    };
    let (input, path, disposition): (Input, _, _) = match asked.await {
        Ok(asked) => asked,
        Err(error) => return failed(api, &error),
    };
    let disposition = match disposition {
        Some(ContentQueryDisposition::Inline) => Disposition::Inline,
        Some(ContentQueryDisposition::Attachment) | None => Disposition::Attachment,
    };
    let options = ContentOptions::new(&meta, head, disposition, CONTENT_HEADERS);
    let read = async {
        let files = &api.use_cases.read_content;
        let choose = |size| options.choose(size);
        files.execute(input.caller()?, &path, &choose).await
    };
    let content = read.await;
    answer_content(api, &options, content).await
}

/// `refused` while no range was refused: no file is that large.
const NONE: u64 = u64::MAX;

/// File content (GET or HEAD) with `Range` support: 416 for a range outside the file, 206 for a
/// satisfiable range, the content type inline only for passive types (brief 12). `content` is what a use
/// case read with the range of `options`.
pub(super) async fn answer_content(
    api: &Context,
    options: &ContentOptions,
    content: Result<FileContent, DomainError>,
) -> StreamResponse {
    let size = options.refused.load(Ordering::Relaxed);
    if size != NONE {
        return StreamResponse::new(416, ResponseBody::Empty)
            .with_all(options.headers)
            .with("accept-ranges", "bytes")
            .with("content-range", format!("bytes */{size}"));
    }
    let answered = async { file_response(options, content?).await };
    let answer = answered.await.unwrap_or_else(|error| failed(api, &error));
    answer.with_all(options.headers)
}

async fn file_response(
    options: &ContentOptions,
    content: FileContent,
) -> Result<StreamResponse, DomainError> {
    let FileContent {
        entry, size, range, ..
    } = content;
    let body = if options.head {
        ResponseBody::Empty
    } else {
        ResponseBody::Stream(started(content.data).await?)
    };
    // The name the user asked for: a link downloads under its own name.
    let name = content.requested_name.to_string();
    let content_type = match options.disposition {
        Disposition::Inline => inline_content_type(&name),
        Disposition::Attachment => "application/octet-stream",
    };
    let status = if range.is_some() { 206 } else { 200 };
    let length = range.map_or(size, |ContentRange { start, end }| end - start);
    let mut response = StreamResponse::new(status, body)
        .with("content-type", content_type)
        .with(
            "content-disposition",
            content_disposition(options.disposition, &name),
        )
        .with("accept-ranges", "bytes")
        .with("last-modified", http_date(entry.mtime_ms))
        .with("cache-control", "private, no-cache")
        .with("content-length", length.to_string());
    if let Some(ContentRange { start, end }) = range {
        let part = format!("bytes {start}-{}/{size}", end.saturating_sub(1));
        response.headers.set("content-range", part);
    }
    Ok(response)
}
