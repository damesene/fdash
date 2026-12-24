//! No counterpart: JavaScript strings are UTF-16 and may hold a surrogate without its partner.

use std::borrow::Cow;
use std::cmp::Ordering;
use std::fmt;

/// Text as JSON and JavaScript know it. Almost always it is Unicode text; when a peer sends a lone
/// surrogate (`"\udc80"`), the UTF-16 units are kept, so the text goes back as it came.
///
/// Its order is JavaScript's: by UTF-16 units, not by bytes.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct WireText(Repr);

#[derive(Clone, PartialEq, Eq, Hash)]
enum Repr {
    Unicode(String),
    /// Units with at least one lone surrogate; everything else is `Unicode`, so equal texts have
    /// one representation.
    Units(Box<[u16]>),
}

impl WireText {
    /// Text from UTF-16 units.
    pub fn from_utf16(units: &[u16]) -> Self {
        String::from_utf16(units).map_or_else(|_| Self(Repr::Units(units.into())), Self::from)
    }

    /// The text, or `None` when it holds a lone surrogate.
    pub fn as_str(&self) -> Option<&str> {
        match &self.0 {
            Repr::Unicode(text) => Some(text),
            Repr::Units(_) => None,
        }
    }

    /// The text with U+FFFD in place of each lone surrogate, for display and logs.
    pub fn to_string_lossy(&self) -> Cow<'_, str> {
        match &self.0 {
            Repr::Unicode(text) => Cow::Borrowed(text),
            Repr::Units(units) => Cow::Owned(String::from_utf16_lossy(units)),
        }
    }

    /// The text, or `Err` with itself when it holds a lone surrogate.
    pub fn into_string(self) -> Result<String, Self> {
        match self.0 {
            Repr::Unicode(text) => Ok(text),
            Repr::Units(units) => Err(Self(Repr::Units(units))),
        }
    }

    /// The UTF-16 units, as `charCodeAt` gives them.
    pub fn units(&self) -> Units<'_> {
        match &self.0 {
            Repr::Unicode(text) => Units::Unicode(text.encode_utf16()),
            Repr::Units(units) => Units::Units(units.iter().copied()),
        }
    }

    /// The number of code points; a lone surrogate counts as one.
    pub fn code_point_count(&self) -> usize {
        match &self.0 {
            Repr::Unicode(text) => text.chars().count(),
            Repr::Units(units) => char::decode_utf16(units.iter().copied()).count(),
        }
    }

    pub fn is_empty(&self) -> bool {
        matches!(&self.0, Repr::Unicode(text) if text.is_empty())
    }
}

/// The UTF-16 units of a [`WireText`].
#[derive(Debug, Clone)]
pub enum Units<'a> {
    Unicode(std::str::EncodeUtf16<'a>),
    Units(std::iter::Copied<std::slice::Iter<'a, u16>>),
}

impl Iterator for Units<'_> {
    type Item = u16;

    fn next(&mut self) -> Option<u16> {
        match self {
            Self::Unicode(units) => units.next(),
            Self::Units(units) => units.next(),
        }
    }
}

impl Default for WireText {
    fn default() -> Self {
        Self::from(String::new())
    }
}

impl From<String> for WireText {
    fn from(text: String) -> Self {
        Self(Repr::Unicode(text))
    }
}

impl From<&str> for WireText {
    fn from(text: &str) -> Self {
        Self::from(text.to_owned())
    }
}

impl PartialEq<str> for WireText {
    fn eq(&self, other: &str) -> bool {
        self.as_str() == Some(other)
    }
}

impl PartialEq<&str> for WireText {
    fn eq(&self, other: &&str) -> bool {
        self == *other
    }
}

impl Ord for WireText {
    fn cmp(&self, other: &Self) -> Ordering {
        self.units().cmp(other.units())
    }
}

impl PartialOrd for WireText {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl fmt::Debug for WireText {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.0 {
            Repr::Unicode(text) => fmt::Debug::fmt(text, formatter),
            Repr::Units(units) => {
                formatter.write_str("\"")?;
                for unit in char::decode_utf16(units.iter().copied()) {
                    match unit {
                        Ok(character) => write!(formatter, "{}", character.escape_debug())?,
                        Err(lone) => write!(formatter, "\\u{{{:x}}}", lone.unpaired_surrogate())?,
                    }
                }
                formatter.write_str("\"")
            }
        }
    }
}

/// White space as `\s` and `trim` of JavaScript know it: U+FEFF is, U+0085 is not.
pub fn is_space(character: char) -> bool {
    character == '\u{feff}' || (character.is_whitespace() && character != '\u{85}')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn well_formed_units_become_unicode_text() {
        let text = WireText::from_utf16(&[0x61, 0xd83d, 0xde00]);
        assert_eq!(text.as_str(), Some("a\u{1f600}"));
        assert_eq!(text, WireText::from("a\u{1f600}"));
        assert_eq!(text.code_point_count(), 2);
        assert_eq!(text.units().count(), 3);
    }

    #[test]
    fn a_lone_surrogate_is_kept() {
        let units = [0x61, 0xdc80, 0x62];
        let text = WireText::from_utf16(&units);
        assert_eq!(text.as_str(), None);
        assert_eq!(text.units().collect::<Vec<_>>(), units);
        assert_eq!(text.to_string_lossy(), "a\u{fffd}b");
        assert_eq!(text.code_point_count(), 3);
        assert_eq!(format!("{text:?}"), "\"a\\u{dc80}b\"");
        assert!(text.into_string().is_err());
    }

    #[test]
    fn the_order_is_by_utf16_units() {
        // By bytes U+FF5E comes before U+1F600, by units the surrogate pair comes first.
        let mut texts = ["\u{ff5e}", "b", "\u{1f600}", "a"].map(WireText::from);
        texts.sort();
        assert_eq!(
            texts,
            ["a", "b", "\u{1f600}", "\u{ff5e}"].map(WireText::from)
        );
    }
}
