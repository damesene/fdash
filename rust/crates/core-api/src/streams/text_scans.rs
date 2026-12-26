//! The answers of the scans of text files: JSON lines, sent as they come (ADR-0051).

use std::num::NonZeroU64;

use bytes::Bytes;
use fdash_application::ports::{ByteSource, TextMatch};
use fdash_application::text_scans::{ScanNews, ScanNewsStream, TextAt};
use fdash_application::use_cases::{TextFinding, TextLineFound, TextQuery};
use fdash_contracts::{
    ErrorBody, TEXT_MATCHES_MAX, TextLinesItem, TextLinesItemEnd, TextLinesItemError,
    TextLinesItemLine, TextLinesItemProgress, TextLinesQuery, TextMatchesItem, TextMatchesItemEnd,
    TextMatchesItemError, TextMatchesItemMatch, TextMatchesItemPart, TextMatchesItemProgress,
    TextMatchesQuery, TextMatchesQueryDirection, TextMatchesQueryMatchCase, Wire,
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

/// `GET /fs/text/matches`: where a text is found, or how often in each part of the file.
pub(super) async fn text_matches(api: &Context, request: StreamRequest) -> StreamResponse {
    let answer = matches(api, request).await;
    let answer = answer.unwrap_or_else(|error| failed(api, &error));
    answer.with_all(CAPABILITY_CONTENT_HEADERS)
}

async fn matches(api: &Context, request: StreamRequest) -> Result<StreamResponse, DomainError> {
    let head = request.head;
    let (mut input, _) = request.prepared(api).await?;
    let query = input.query::<TextMatchesQuery>()?;
    let limit = number(&query.limit)?;
    if limit > TEXT_MATCHES_MAX {
        return Err(invalid("This is more than one answer has"));
    }
    if head {
        return Ok(json_lines(ResponseBody::Empty));
    }
    let place = |byte: &Option<String>| byte.as_deref().map(number).transpose();
    let wanted = TextQuery {
        match_case: query.match_case == Some(TextMatchesQueryMatchCase::True),
        from: place(&query.from)?,
        to: place(&query.to)?,
        is_back: query.direction == Some(TextMatchesQueryDirection::Back),
        limit: NonZeroU64::new(limit),
        query: query.query.to_string_lossy().into_owned(),
    };
    let scans = &api.use_cases.read_text_matches;
    let encoding = text_encoding_from_dto(query.encoding);
    let news = scans.execute(&query.token, encoding, wanted).await?;
    let body = told(api, news, |news| {
        vec![match news {
            Ok(ScanNews::Waiting) => TextMatchesItem::Waiting,
            Ok(ScanNews::Progress { read, of }) => {
                TextMatchesItem::Progress(TextMatchesItemProgress { read, of })
            }
            Ok(ScanNews::Found(found)) => match_item(found),
            Err(error) => TextMatchesItem::Error(TextMatchesItemError { error }),
        }]
    });
    Ok(json_lines(ResponseBody::Stream(body.await?)))
}

const fn match_item(found: TextFinding) -> TextMatchesItem {
    match found {
        TextFinding::Match(TextMatch { byte, bytes }) => {
            TextMatchesItem::Match(TextMatchesItemMatch { byte, bytes })
        }
        TextFinding::Part {
            byte,
            bytes,
            matches,
        } => TextMatchesItem::Part(TextMatchesItemPart {
            byte,
            bytes,
            matches,
        }),
        TextFinding::End { size, matches } => {
            TextMatchesItem::End(TextMatchesItemEnd { size, matches })
        }
    }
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
