//! Counterpart of zod's `z.url()`: a WHATWG URL as text.

use std::ops::Deref;

/// A URL as it was written, without spaces around it and without tabs and line breaks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebUrl(String);

impl WebUrl {
    /// Reads `text` as the URL parser of a browser does; `None` when it is not a URL.
    pub fn parse(text: &str) -> Option<Self> {
        let trimmed = text.trim_matches(is_js_space);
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

/// What `String.prototype.trim` removes.
fn is_js_space(character: char) -> bool {
    // U+0085 is white space in Unicode but not in JavaScript, U+FEFF the other way round.
    character == '\u{feff}' || (character.is_whitespace() && character != '\u{85}')
}
