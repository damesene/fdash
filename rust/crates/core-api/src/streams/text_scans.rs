//! The answers of the scans of text files: JSON lines, sent as they come (ADR-0051).

use bytes::Bytes;
use fdash_application::ports::ByteSource;
use fdash_application::text_scans::{ScanNews, ScanNewsStream, TextAt};
use fdash_application::use_cases::TextLineFound;
use fdash_contracts::{
    ErrorBody, TextLinesItem, TextLinesItemEnd, TextLinesItemError, TextLinesItemLine,
    TextLinesItemProgress, TextLinesQuery, Wire,
};
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::{StreamExt as _, stream};

use super::failed;
use super::request::StreamRequest;
use super::response::{ResponseBody, StreamResponse};
use super::security_headers::CAPABILITY_CONTENT_HEADERS;
use crate::dispatch::Context;
use crate::wire::text_encoding_from_dto;

const JSON_LINES: &str = "application/x-ndjson";

/// `GET /fs/text/lines`: the line at a byte, or where a line begins.
pub(super) async fn text_lines(api: &Context, request: StreamRequest) -> StreamResponse {
    let answer = lines(api, request).await;
    let answer = answer.unwrap_or_else(|error| failed(api, &error));
    answer.with_all(CAPABILITY_CONTENT_HEADERS)
}

async fn lines(api: &Context, request: StreamRequest) -> Result<StreamResponse, DomainError> {
    let head = request.head;
    let (mut input, _) = request.prepared(api).await?;
    let query = input.query::<TextLinesQuery>()?;
    let at = match (&query.byte, &query.line) {
        (Some(byte), None) => TextAt::Byte(number(byte)?),
        (None, Some(line)) => TextAt::Line(number(line)?),
        _ => return Err(invalid("Give either a byte or a line")),
    };
    if head {
        // Without a scan nothing is known.
        return Ok(json_lines(ResponseBody::Empty));
    }
    let scans = &api.use_cases.read_text_lines;
    let encoding = text_encoding_from_dto(query.encoding);
    let news = scans.execute(&query.token, encoding, at).await?;
    let found = |TextLineFound { line, size }| {
        let line = TextLinesItemLine {
            line: line.line,
            byte: line.byte,
            lines: line.lines,
        };
        let end = TextLinesItemEnd { size };
        [TextLinesItem::Line(line), TextLinesItem::End(end)]
    };
    let body = told(api, news, move |news| match news {
        Ok(ScanNews::Waiting) => vec![TextLinesItem::Waiting],
        Ok(ScanNews::Progress { read, of }) => {
            vec![TextLinesItem::Progress(TextLinesItemProgress { read, of })]
        }
        Ok(ScanNews::Found(line)) => found(line).into(),
        Err(error) => vec![TextLinesItem::Error(TextLinesItemError { error })],
    });
    Ok(json_lines(ResponseBody::Stream(body.await?)))
}

/// What a scan tells as lines of JSON. A failure before anything else is one of the request.
async fn told<T: Send + 'static, Item: Wire>(
    api: &Context,
    mut news: ScanNewsStream<T>,
    items_of: impl Fn(Result<ScanNews<T>, ErrorBody>) -> Vec<Item> + Send + 'static,
) -> Result<ByteSource, DomainError> {
    let first = news.next().await.transpose()?;
    let errors = api.errors.clone();
    let told = stream::iter(first.map(Ok)).chain(news).map(move |news| {
        let news = news.map_err(|error| errors.body(&error).error);
        let mut lines = String::new();
        for item in items_of(news) {
            lines.push_str(&item.to_json_text());
            lines.push('\n');
        }
        Ok(Bytes::from(lines))
    });
    Ok(told.boxed())
}

fn json_lines(body: ResponseBody) -> StreamResponse {
    StreamResponse::new(200, body)
        .with("content-type", JSON_LINES)
        .with("cache-control", "no-store")
        // A proxy that collects the answer would hold back the progress and what is found first.
        .with("x-accel-buffering", "no")
}

/// The schema of the query allows only digits.
fn number(text: &str) -> Result<u64, DomainError> {
    text.parse()
        .map_err(|_| invalid("A place in a file is a number"))
}

fn invalid(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::ValidationError, message)
}
