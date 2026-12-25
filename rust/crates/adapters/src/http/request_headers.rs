//! The headers of a request, as `fetch` of Node sends them. What is said here was compared with it by a run.

use ureq::http::HeaderName;
use ureq::http::header::{
    ACCEPT_ENCODING, CONNECTION, CONTENT_LENGTH, COOKIE, EXPECT, HOST, HeaderMap, HeaderValue,
    RANGE, TRANSFER_ENCODING, UPGRADE,
};

/// The headers of a request as `fetch` sends them for a plugin. Those that say where the request goes
/// and where it ends are the client's: with a `host` of its own, a plugin would reach another site of the
/// server its network permission names, and with a wrong length begin a second request. `body` is the
/// length of the body, if there is one.
pub(super) fn request_headers(
    given: &[(String, String)],
    body: Option<usize>,
) -> Result<HeaderMap, String> {
    let mut headers = joined(given)?;
    headers.remove(HOST);
    headers.remove("sec-fetch-mode");
    let length = headers.remove(CONTENT_LENGTH);
    let connection = headers.remove(CONNECTION);
    let refused = |name: &HeaderName| Err(format!("The header '{name}' cannot be sent"));
    if length.is_some_and(|length| !is_length(length.as_bytes(), body)) {
        return refused(&CONTENT_LENGTH);
    }
    for name in [
        TRANSFER_ENCODING,
        UPGRADE,
        EXPECT,
        HeaderName::from_static("keep-alive"),
    ] {
        if headers.contains_key(&name) {
            return refused(&name);
        }
    }
    if let Some(connection) = connection {
        let options = connection.as_bytes().split(|byte| *byte == b',');
        let mut options = options.map(<[u8]>::trim_ascii);
        // They have the form of a header's name.
        if options
            .clone()
            .any(|option| HeaderName::from_bytes(option).is_err())
        {
            return refused(&CONNECTION);
        }
        // The only one that means something for a single request.
        if options.any(|option| option.eq_ignore_ascii_case(b"close")) {
            headers.insert(CONNECTION, HeaderValue::from_static("close"));
        }
    }
    if headers.contains_key(RANGE) && !headers.contains_key(ACCEPT_ENCODING) {
        // A part of a compressed body cannot be unpacked.
        headers.insert(ACCEPT_ENCODING, HeaderValue::from_static("identity"));
    }
    Ok(headers)
}

/// One value for each name, in whatever case it was written.
fn joined(given: &[(String, String)]) -> Result<HeaderMap, String> {
    let mut headers = HeaderMap::new();
    for (given_name, value) in given {
        let invalid = || format!("Invalid header '{given_name}'");
        let name = HeaderName::try_from(given_name).map_err(|_| invalid())?;
        let mut value = header_value(value).ok_or_else(invalid)?;
        if let Some(before) = headers.get(&name) {
            let separator: &[u8] = if name == COOKIE { b"; " } else { b", " };
            let all = [before.as_bytes(), separator, value.as_bytes()].concat();
            value = HeaderValue::from_bytes(&all).map_err(|_| invalid())?;
        }
        headers.insert(name, value);
    }
    Ok(headers)
}

/// A header is bytes; JavaScript sees each as the character with its number.
fn header_value(text: &str) -> Option<HeaderValue> {
    let trimmed = text.trim_matches([' ', '\t', '\r', '\n']);
    let bytes: Option<Vec<_>> = trimmed
        .chars()
        .map(|char| u8::try_from(char).ok())
        .collect();
    HeaderValue::from_bytes(&bytes?).ok()
}

/// Whether the text is a number and, with a body, its length. Without a body `fetch` sends none.
fn is_length(text: &[u8], body: Option<usize>) -> bool {
    let is_number = !text.is_empty() && text.iter().all(u8::is_ascii_digit);
    let number = || str::from_utf8(text).ok()?.parse().ok();
    is_number && body.is_none_or(|length| number() == Some(length))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(given: &[(&str, &str)], body: Option<usize>) -> Result<Vec<String>, String> {
        let given: Vec<_> = given
            .iter()
            .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
            .collect();
        let headers = request_headers(&given, body)?;
        let lines = headers.iter().map(|(name, value)| {
            let value = String::from_utf8_lossy(value.as_bytes());
            format!("{name}: {value}")
        });
        Ok(lines.collect())
    }

    #[test]
    fn leaves_out_what_the_client_says_itself() {
        let given = [
            ("hOsT", "other.example"),
            ("Content-Length", "05"),
            ("Connection", "keep-alive"),
            ("X-A", "1"),
            ("x-a", "2"),
        ];
        let sent = Ok(vec!["x-a: 1, 2".to_owned()]);
        assert_eq!(headers(&given, Some(5)), sent);
    }

    #[test]
    fn refuses_what_would_change_where_the_request_ends() {
        for (name, value) in [
            ("Transfer-Encoding", "chunked"),
            ("UPGRADE", "websocket"),
            ("expect", "100-continue"),
            ("Keep-Alive", "timeout=5"),
            ("content-length", "4"),
            ("content-length", "5, 5"),
            ("content-length", "99999999999999999999999"),
            ("connection", "a b"),
            ("x", "a\r\nhost: b"),
        ] {
            let sent = headers(&[(name, value)], Some(5));
            assert!(sent.is_err(), "{name}: {value} left as {sent:?}");
        }
    }
}
