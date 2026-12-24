//! Counterpart of the content type parsers of Fastify, which read the bodies of the JSON routes.

use fdash_application::ports::RequestMeta;
use fdash_json::Json;
use futures_util::StreamExt as _;

use super::incoming_body::IncomingBody;

/// A request that is not one of the API: a body of another type, that is too large or no JSON, or a path
/// with a broken escape. The contract of the route is not even asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Malformed;

/// The most bytes of a body when its route sets no limit of its own (`bodyLimitBytes`).
pub(super) const DEFAULT_BODY_LIMIT: u64 = 1024 * 1024;

/// The JSON body of a changing request, or nothing when it has none.
pub(super) async fn read_json(
    request: &RequestMeta,
    mut body: IncomingBody,
    limit: u64,
) -> Result<Option<Json>, Malformed> {
    let header = |name| request.values(name).next();
    let length = header("content-length");
    let Some(content_type) = header("content-type") else {
        let is_empty = header("transfer-encoding").is_none() && matches!(length, None | Some("0"));
        return if is_empty { Ok(None) } else { Err(Malformed) };
    };
    let is_text = match media_type(content_type).as_str() {
        "application/json" => false,
        // Fastify reads it as a text, and no contract takes one.
        "text/plain" => true,
        _ => return Err(Malformed),
    };
    let announced = length.and_then(|length| length.parse::<u64>().ok());
    if announced.is_some_and(|length| length > limit) {
        return Err(Malformed);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = body.next().await {
        let chunk = chunk.map_err(|_| Malformed)?;
        let length = u64::try_from(bytes.len() + chunk.len());
        if length.is_ok_and(|length| length > limit) {
            return Err(Malformed);
        }
        bytes.extend_from_slice(&chunk);
    }
    let text = String::from_utf8_lossy(&bytes);
    if is_text {
        return Ok(Some(text.into_owned().into()));
    }
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    Json::parse(text).map(Some).map_err(|_| Malformed)
}

/// The type of a `Content-Type` header, without its parameters.
fn media_type(header: &str) -> String {
    let media_type = header.split(';').next().unwrap_or_default();
    media_type.trim().to_ascii_lowercase()
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use fdash_application::ports::RequestMeta;
    use fdash_json::Json;

    use super::{IncomingBody, Malformed, read_json};

    async fn read(headers: &[(&str, &str)], body: &'static str) -> Result<Option<Json>, Malformed> {
        let headers = headers.iter();
        let headers = headers.map(|(name, value)| ((*name).to_owned(), (*value).to_owned()));
        let request = RequestMeta {
            headers: headers.collect(),
            remote_address: None,
        };
        read_json(&request, IncomingBody::new(Body::from(body)), 8).await
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_request_without_a_type_must_have_no_body() {
        assert_eq!(read(&[], "").await, Ok(None));
        assert_eq!(read(&[("content-length", "0")], "").await, Ok(None));
        assert_eq!(read(&[("content-length", "2")], "{}").await, Err(Malformed));
        let chunked = [("transfer-encoding", "chunked")];
        assert_eq!(read(&chunked, "{}").await, Err(Malformed));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn reads_json_and_hands_on_plain_text() {
        let empty = Json::parse("{}").unwrap();
        for content_type in ["application/json", "Application/JSON; charset=utf-8"] {
            let read = read(&[("content-type", content_type)], "{}").await;
            assert_eq!(read, Ok(Some(empty.clone())), "{content_type}");
        }
        let json = [("content-type", "application/json")];
        assert_eq!(read(&json, "\u{feff}{}").await, Ok(Some(empty)));
        let text = read(&[("content-type", "text/plain")], "{}").await;
        assert_eq!(text, Ok(Some("{}".into())));
        for content_type in [
            "text/xml",
            "application/jsonx",
            "application/problem+json",
            "",
        ] {
            let read = read(&[("content-type", content_type)], "{}").await;
            assert_eq!(read, Err(Malformed), "{content_type}");
        }
        for broken in ["", "{", "{}x"] {
            assert_eq!(read(&json, broken).await, Err(Malformed), "{broken}");
        }
    }

    #[tokio::test(flavor = "current_thread")]
    async fn refuses_a_body_over_the_limit_announced_or_not() {
        let json = ("content-type", "application/json");
        assert!(read(&[json], "[1,2,34]").await.is_ok());
        assert_eq!(read(&[json], "[1,2,345]").await, Err(Malformed));
        let announced = [json, ("content-length", "9")];
        assert_eq!(read(&announced, "{}").await, Err(Malformed));
    }
}
