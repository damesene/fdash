//! Counterpart of zod's string formats and length checks.

use super::message::{Subject, out_of_range};
use super::{Bound, LengthCheck, TextFormat, WebUrl};
use crate::json::Json;
use crate::text::WireText;

/// The issue of a text that is not of its format.
pub(super) fn format_issue(format: TextFormat, text: &WireText) -> Option<&'static str> {
    let (valid, message) = match format {
        TextFormat::Base64 => (
            text.as_str().is_some_and(is_base64),
            "Invalid base64-encoded string",
        ),
        TextFormat::Url => (
            text.as_str()
                .is_some_and(|text| WebUrl::parse(text).is_some()),
            "Invalid URL",
        ),
    };
    (!valid).then_some(message)
}

/// `atob` accepts the text and its length is a multiple of 4. Bits left over at the end may be set.
fn is_base64(text: &str) -> bool {
    let data = text
        .strip_suffix("==")
        .or_else(|| text.strip_suffix('='))
        .unwrap_or(text);
    text.len().is_multiple_of(4)
        && data.len() % 4 != 1
        && data
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/'))
}

/// zod measures whatever has a `length`, also after a wrong type: a list where text is expected gets
/// both issues. `None` when the check passes or the value has no length.
pub(super) fn length_issue(check: &LengthCheck, value: Option<&Json>) -> Option<String> {
    let (subject, length) = match value? {
        Json::Text(text) => (Subject::Characters, text.code_point_count()),
        Json::List(items) => (Subject::Items, items.len()),
        _ => return None,
    };
    let limit = check.limit;
    let failed = match check.bound {
        Bound::Min => length < limit,
        Bound::Max => length > limit,
    };
    failed.then(|| {
        check.message.map_or_else(
            || out_of_range(check.bound, subject, true, &limit.to_string()),
            str::to_owned,
        )
    })
}
