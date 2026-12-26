//! JSON leaves the server compressed for clients that take it (ADR-0057). Files stay as they are: their length is known.

use std::io::{self, Write as _};

use axum::body::Bytes;
use fdash_application::ports::{ByteSource, RequestMeta};
use fdash_core_api::{ResponseBody, StreamResponse};
use fdash_domain::{DomainError, DomainErrorCode};
use flate2::Compression;
use flate2::write::GzEncoder;
use futures_util::{StreamExt as _, stream};

/// A smaller body hardly shrinks.
const MIN_BYTES: usize = 1024;
/// How much is compressed at a time: other requests of the thread get their turn in between.
const PIECE_BYTES: usize = 64 * 1024;

/// `answer` in gzip when it is JSON and `request` allows it. What a stream sends arrives as soon as before.
pub(super) fn compressed(answer: StreamResponse, request: &RequestMeta) -> StreamResponse {
    if !is_json(&answer) {
        return answer;
    }
    let answer = answer.with("vary", "accept-encoding");
    let mut headers = request.headers.iter();
    let accepted = headers.find(|(name, _)| name == "accept-encoding");
    if !accepted.is_some_and(|(_, accepted)| takes_gzip(accepted)) {
        return answer;
    }
    let StreamResponse {
        status,
        headers,
        body,
    } = answer;
    let (body, is_packed) = match body {
        ResponseBody::Whole(text) if text.len() >= MIN_BYTES => (packed(pieces(text), false), true),
        ResponseBody::Stream(source) => (packed(source, true), true),
        body => (body, false),
    };
    let answer = StreamResponse {
        status,
        headers,
        body,
    };
    if is_packed {
        answer.with("content-encoding", "gzip")
    } else {
        answer
    }
}

/// An answer that says its length is a file, also when it holds JSON.
fn is_json(answer: &StreamResponse) -> bool {
    let kind = answer.headers.get("content-type").unwrap_or_default();
    let kind = kind.split(';').next().unwrap_or_default();
    matches!(kind, "application/json" | "application/x-ndjson")
        && answer.headers.get("content-length").is_none()
}

/// Whether `accept-encoding` names gzip and does not refuse it with a weight of zero.
fn takes_gzip(accepted: &str) -> bool {
    accepted.split(',').any(|coding| {
        let mut parts = coding.split(';').map(str::trim);
        let is_gzip = parts
            .next()
            .is_some_and(|name| name.eq_ignore_ascii_case("gzip"));
        let weight = parts.find_map(|part| part.strip_prefix("q="));
        let is_refused = weight.is_some_and(|weight| weight.parse::<f32>().is_ok_and(|q| q <= 0.0));
        is_gzip && !is_refused
    })
}

fn pieces(text: Bytes) -> ByteSource {
    let pieces = stream::unfold(text, |mut rest| async move {
        let piece = rest.split_to(rest.len().min(PIECE_BYTES));
        (!piece.is_empty()).then_some((Ok(piece), rest))
    });
    pieces.boxed()
}

/// With `at_once` every item of `source` can be unpacked when it arrives, without waiting for the next.
fn packed(source: ByteSource, at_once: bool) -> ResponseBody {
    let encoder = GzEncoder::new(Vec::new(), Compression::fast());
    let state = Some((source, encoder));
    let packed = stream::unfold(state, move |state| async move {
        let (mut source, mut encoder) = state?;
        Some(match source.next().await {
            Some(Ok(bytes)) => match add(&mut encoder, &bytes, at_once) {
                Ok(packed) => (Ok(packed), Some((source, encoder))),
                Err(error) => (Err(failed(&error)), None),
            },
            Some(Err(error)) => (Err(error), None),
            None => (
                encoder
                    .finish()
                    .map(Bytes::from)
                    .map_err(|error| failed(&error)),
                None,
            ),
        })
    });
    // The encoder keeps small pieces for itself.
    let packed = packed.filter(|bytes| {
        let is_something = !bytes.as_ref().is_ok_and(Bytes::is_empty);
        std::future::ready(is_something)
    });
    ResponseBody::Stream(packed.boxed())
}

fn add(encoder: &mut GzEncoder<Vec<u8>>, bytes: &Bytes, at_once: bool) -> io::Result<Bytes> {
    encoder.write_all(bytes)?;
    if at_once {
        encoder.flush()?;
    }
    Ok(std::mem::take(encoder.get_mut()).into())
}

/// Writing into memory does not fail; a body that did would end short.
fn failed(error: &io::Error) -> DomainError {
    DomainError::new(DomainErrorCode::IoError, error.to_string())
}

#[cfg(test)]
mod tests {
    use std::io::Read as _;

    use axum::body::Bytes;
    use fdash_application::ports::{RequestMeta, byte_source};
    use fdash_core_api::{ResponseBody, StreamResponse};
    use flate2::read::GzDecoder;
    use futures_util::{FutureExt as _, StreamExt as _, stream};

    use super::{compressed, takes_gzip};

    fn asking(encoding: &str) -> RequestMeta {
        let headers = [("accept-encoding".to_owned(), encoding.to_owned())];
        RequestMeta {
            headers: headers.into_iter().collect(),
            remote_address: None,
        }
    }

    fn json(body: ResponseBody) -> StreamResponse {
        StreamResponse::new(200, body).with("content-type", "application/json; charset=utf-8")
    }

    async fn bytes_of(body: ResponseBody) -> Vec<u8> {
        let ResponseBody::Stream(body) = body else {
            panic!("not a stream: {body:?}");
        };
        let pieces: Vec<Bytes> = body.map(Result::unwrap).collect().await;
        pieces.concat()
    }

    #[tokio::test]
    async fn the_text_of_an_answer_is_the_same_after_unpacking_and_smaller_before() {
        let text = "[\"photo.jpg\"]".repeat(20_000);
        let answer = json(ResponseBody::Whole(text.clone().into()));
        let answer = compressed(answer, &asking("br, gzip"));
        assert_eq!(answer.headers.get("content-encoding"), Some("gzip"));
        assert_eq!(answer.headers.get("vary"), Some("accept-encoding"));
        let packed = bytes_of(answer.body).await;
        assert!(packed.len() < text.len() / 10, "{} bytes", packed.len());
        let mut unpacked = String::new();
        GzDecoder::new(&*packed)
            .read_to_string(&mut unpacked)
            .unwrap();
        assert_eq!(unpacked, text);
    }

    #[tokio::test]
    async fn a_line_can_be_read_before_the_next_one_is_there() {
        let first = stream::iter([Ok(Bytes::from("{\"a\":1}\n"))]);
        let lines = ResponseBody::Stream(first.chain(stream::pending()).boxed());
        let lines = StreamResponse::new(200, lines).with("content-type", "application/x-ndjson");
        let ResponseBody::Stream(mut packed) = compressed(lines, &asking("gzip")).body else {
            panic!("not a stream");
        };
        let piece = packed.next().await.unwrap().unwrap();
        let mut line = [0; 8];
        GzDecoder::new(&*piece).read_exact(&mut line).unwrap();
        assert_eq!(&line, b"{\"a\":1}\n");
        assert!(packed.next().now_or_never().is_none());
    }

    #[test]
    fn small_answers_files_and_clients_without_gzip_get_plain_bytes() {
        let large = || ResponseBody::Whole(vec![b' '; 5000].into());
        let is_plain = |answer: StreamResponse, encoding: &str| {
            let answer = compressed(answer, &asking(encoding));
            answer.headers.get("content-encoding").is_none()
        };
        assert!(!is_plain(json(large()), "gzip"));
        assert!(is_plain(json(large()), "br"));
        assert!(is_plain(json(ResponseBody::Whole("{}".into())), "gzip"));
        let file = json(ResponseBody::Stream(byte_source("{}"))).with("content-length", "2");
        assert!(is_plain(file, "gzip"));
        let page = StreamResponse::new(200, large()).with("content-type", "text/html");
        assert!(is_plain(page, "gzip"));
    }

    #[test]
    fn gzip_counts_as_taken_unless_its_weight_is_zero() {
        assert!(takes_gzip("gzip, deflate, br, zstd"));
        assert!(takes_gzip("br;q=1.0, GZIP;q=0.8"));
        assert!(!takes_gzip("gzip;q=0, br"));
        assert!(!takes_gzip("identity"));
        assert!(!takes_gzip(""));
    }
}
