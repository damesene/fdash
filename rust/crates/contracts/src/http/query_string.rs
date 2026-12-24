//! Counterpart of `packages/contracts/src/http/query-string.ts`: the strict reading of a query.

use std::collections::HashSet;

use crate::json::{Json, JsonObject};

/// The parameters of a query string without its `?`, as the JSON object its route's schema checks.
/// `None` when an escape does not decode to UTF-8 (a wrongly encoded path must not name another
/// file) or a key comes twice. A `+` is a plus sign.
pub fn decode_query(query: &str) -> Option<JsonObject> {
    let mut keys = HashSet::new();
    query
        .split('&')
        .filter(|part| !part.is_empty())
        .map(|part| {
            let (key, value) = part.split_once('=').unwrap_or((part, ""));
            let key = decode_component(key)?;
            let value = decode_component(value)?;
            keys.insert(key.clone())
                .then(|| (key, Json::from(value.as_str())))
        })
        .collect()
}

/// `decodeURIComponent`.
fn decode_component(text: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.bytes();
    while let Some(byte) = rest.next() {
        bytes.push(match byte {
            b'%' => hex_digit(rest.next()?)? << 4 | hex_digit(rest.next()?)?,
            _ => byte,
        });
    }
    String::from_utf8(bytes).ok()
}

fn hex_digit(byte: u8) -> Option<u8> {
    let digit = char::from(byte).to_digit(16)?;
    u8::try_from(digit).ok()
}
