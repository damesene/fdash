//! No counterpart: a JavaScript regular expression of a schema.

use std::sync::OnceLock;

use regress::Regex;

use crate::text::WireText;

/// A regular expression with ECMAScript's meaning, compiled on first use.
#[derive(Debug)]
pub struct Pattern {
    source: &'static str,
    compiled: OnceLock<Option<Regex>>,
}

impl Pattern {
    pub const fn new(source: &'static str) -> Self {
        Self {
            source,
            compiled: OnceLock::new(),
        }
    }

    pub fn source(&self) -> &'static str {
        self.source
    }

    /// The compiled pattern; `None` when `regress` refuses it, which a test rules out for every
    /// generated pattern.
    pub fn regex(&self) -> Option<&Regex> {
        self.compiled
            .get_or_init(|| Regex::new(self.source).ok())
            .as_ref()
    }

    /// Whether the pattern is found in `text`, as `RegExp.test` answers without the flag `u`.
    pub fn is_match(&self, text: &WireText) -> bool {
        let Some(regex) = self.regex() else {
            return false;
        };
        match text.as_str() {
            Some(ascii) if ascii.is_ascii() => regex.find_ascii(ascii).is_some(),
            // Without `u` JavaScript matches UTF-16 units, so a character outside the BMP is two.
            _ => {
                let units: Vec<u16> = text.units().collect();
                regex.find_from_ucs2(&units, 0).next().is_some()
            }
        }
    }
}
