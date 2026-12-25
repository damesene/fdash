//! A URL as text, accepted when zod's `z.url()` accepts it.

use std::ops::Deref;

use fdash_json::is_space;

/// A URL as it was written, without spaces around it and without tabs and line breaks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebUrl(String);

impl WebUrl {
    /// Reads `text` as the URL parser of a browser does; `None` when it is not a URL.
    pub fn parse(text: &str) -> Option<Self> {
        let trimmed = text.trim_matches(is_space);
        url::Url::parse(trimmed).ok()?;
        Some(Self(trimmed.replace(['\t', '\n', '\r'], "")))
    }
}

impl Deref for WebUrl {
    type Target = str;

    fn deref(&self) -> &str {
        &self.0
    }
}
