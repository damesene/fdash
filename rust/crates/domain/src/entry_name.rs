//! The name of a file or folder: any bytes a filesystem may store, with a reversible text form (ADR-0004).

use std::cmp::Ordering;
use std::fmt::{self, Write as _};
use std::sync::Arc;

use fdash_json::WireText;

use crate::errors::DomainError;

/// A single path segment (file or directory name), ADR-0004: the bytes as stored on disk.
///
/// - Usually they are UTF-8. Bytes that are not (possible on Linux) are kept as they are, so every
///   file can be shown, opened, copied and renamed. TypeScript, whose strings hold no bytes, writes
///   such a byte `0xNN` as the lone surrogate `U+DCNN`; [`EntryName::from_text`] and
///   [`EntryName::to_text`] speak that form.
/// - Never Unicode-normalised; compared exactly (case folding only by root capability, `path_key`).
/// - Validation is generic: empty, `.`, `..` and NUL are rejected. `/`, `\` and `:` are allowed here
///   because paths are structured (segments, never joined text); a provider rejects names its platform
///   cannot store (`/` on POSIX, reserved names on Windows) with `INVALID_NAME`.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct EntryName(Arc<[u8]>);

const UNPAIRED: &str = "Name contains an unpaired surrogate";
/// The lone surrogate of the byte 0; only those of the bytes from 0x80 occur.
const ESCAPE_BASE: u16 = 0xdc00;

impl EntryName {
    pub fn parse(name: &str) -> Result<Self, DomainError> {
        Self::from_bytes(name.as_bytes())
    }

    /// A name read from disk. Fails only for names no file can have.
    pub fn from_bytes(name: &[u8]) -> Result<Self, DomainError> {
        let reason = match name {
            b"" => "Name must not be empty",
            b"." | b".." => "Name must not be '.' or '..'",
            _ if name.contains(&0) => "Name must not contain NUL",
            _ => return Ok(Self(name.into())),
        };
        Err(invalid(reason, readable(name)))
    }

    /// A name in the text form of TypeScript, where a byte that is not UTF-8 is a lone surrogate.
    /// Only its canonical form is a name: escaped bytes never spell a valid UTF-8 sequence.
    pub fn from_text(text: &WireText) -> Result<Self, DomainError> {
        if let Some(unicode) = text.as_str() {
            return Self::parse(unicode);
        }
        let refused = |reason| Err(invalid(reason, readable_text(text)));
        if text.units().any(|unit| unit == 0) {
            return refused("Name must not contain NUL");
        }
        let Some(bytes) = unescaped(text) else {
            return refused(UNPAIRED);
        };
        let name = Self::from_valid(bytes);
        if name.to_text() == *text {
            Ok(name)
        } else {
            refused("Name escapes bytes that form valid UTF-8")
        }
    }

    /// For names made of a valid one so that they stay valid.
    pub(crate) fn from_valid(bytes: Vec<u8>) -> Self {
        Self(bytes.into())
    }

    /// The name's bytes as stored on disk.
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }

    /// The name as text, or `None` when it holds bytes that are not valid UTF-8.
    pub fn as_str(&self) -> Option<&str> {
        str::from_utf8(&self.0).ok()
    }

    /// The text form of TypeScript, see [`EntryName::from_text`].
    pub fn to_text(&self) -> WireText {
        if let Some(text) = self.as_str() {
            return text.into();
        }
        WireText::from_utf16(&units(&self.0).collect::<Vec<_>>())
    }

    /// True when the name holds bytes that are not valid UTF-8.
    pub fn has_escaped_bytes(&self) -> bool {
        self.as_str().is_none()
    }

    /// Hidden means "name starts with a dot" in v1.
    pub fn is_hidden(&self) -> bool {
        self.0.starts_with(b".")
    }

    /// Splits `movie.final.mkv` into `movie.final` and `.mkv`. Dotfiles have no extension.
    pub fn split_extension(&self) -> (&[u8], &[u8]) {
        let dot = self.0.iter().rposition(|byte| *byte == b'.');
        dot.filter(|at| *at > 0)
            .and_then(|at| self.0.split_at_checked(at))
            .unwrap_or((&self.0, &[]))
    }

    /// The name in lower case as `toLowerCase` makes it, to compare names without case.
    pub(crate) fn to_lowercase(&self) -> Vec<u8> {
        let mut lower = Vec::with_capacity(self.0.len());
        for chunk in self.0.utf8_chunks() {
            lower.extend_from_slice(chunk.valid().to_lowercase().as_bytes());
            lower.extend_from_slice(chunk.invalid());
        }
        lower
    }
}

/// The order of TypeScript's `<`, by UTF-16 units: the one order in which names are listed. By bytes a
/// character above U+FFFF would come after U+E000 to U+FFFF, not before them.
impl Ord for EntryName {
    fn cmp(&self, other: &Self) -> Ordering {
        let mut differing = self.0.iter().zip(other.0.iter()).filter(|(a, b)| a != b);
        match differing.next() {
            Some((a, b)) if a.is_ascii() && b.is_ascii() => a.cmp(b),
            _ => units(&self.0).cmp(units(&other.0)),
        }
    }
}

impl PartialOrd for EntryName {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// The readable form for messages, titles and logs: a byte that is not UTF-8 is written `\xNN`.
impl fmt::Display for EntryName {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write_readable(&self.0, formatter)
    }
}

impl fmt::Debug for EntryName {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(&readable(&self.0), formatter)
    }
}

/// A character of a name, or a byte that belongs to none.
#[derive(Clone, Copy)]
pub(crate) enum Piece {
    Character(char),
    Byte(u8),
}

impl Piece {
    pub(crate) fn len_utf8(self) -> usize {
        match self {
            Self::Character(character) => character.len_utf8(),
            Self::Byte(_) => 1,
        }
    }

    pub(crate) fn len_utf16(self) -> usize {
        match self {
            Self::Character(character) => character.len_utf16(),
            Self::Byte(_) => 1,
        }
    }
}

/// The name character by character, as `for (const character of name)` gives it.
pub(crate) fn pieces(name: &[u8]) -> impl Iterator<Item = Piece> {
    name.utf8_chunks().flat_map(|chunk| {
        let characters = chunk.valid().chars().map(Piece::Character);
        characters.chain(chunk.invalid().iter().copied().map(Piece::Byte))
    })
}

/// The UTF-16 units of the name's text form.
fn units(name: &[u8]) -> impl Iterator<Item = u16> {
    pieces(name).flat_map(|piece| {
        let mut pair = [0; 2];
        let length = match piece {
            Piece::Character(character) => character.encode_utf16(&mut pair).len(),
            Piece::Byte(byte) => {
                pair = [ESCAPE_BASE + u16::from(byte), 0];
                1
            }
        };
        pair.into_iter().take(length)
    })
}

/// A readable form of any text from outside, always well-formed: an escaped byte becomes `\xNN`, any
/// other lone surrogate `\uXXXX`.
pub fn readable_text(text: &WireText) -> String {
    if let Some(unicode) = text.as_str() {
        return unicode.to_owned();
    }
    let mut readable = String::new();
    for unit in char::decode_utf16(text.units()) {
        // Writing to a `String` cannot fail.
        let _ = match unit {
            Ok(character) => readable.write_char(character),
            Err(lone) => match escaped_byte(lone.unpaired_surrogate()) {
                Some(byte) => write!(readable, "\\x{byte:02X}"),
                None => write!(readable, "\\u{:X}", lone.unpaired_surrogate()),
            },
        };
    }
    readable
}

fn readable(name: &[u8]) -> String {
    let mut text = String::with_capacity(name.len());
    let _ = write_readable(name, &mut text);
    text
}

fn write_readable(name: &[u8], out: &mut dyn fmt::Write) -> fmt::Result {
    for chunk in name.utf8_chunks() {
        out.write_str(chunk.valid())?;
        for byte in chunk.invalid() {
            write!(out, "\\x{byte:02X}")?;
        }
    }
    Ok(())
}

/// The byte a lone surrogate stands for.
fn escaped_byte(unit: u16) -> Option<u8> {
    let byte = u8::try_from(unit.checked_sub(ESCAPE_BASE)?).ok()?;
    (byte >= 0x80).then_some(byte)
}

/// The bytes of a text; `None` when it has a surrogate that stands for no byte.
fn unescaped(text: &WireText) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    for unit in char::decode_utf16(text.units()) {
        match unit {
            Ok(character) => bytes.extend_from_slice(character.encode_utf8(&mut [0; 4]).as_bytes()),
            Err(lone) => bytes.push(escaped_byte(lone.unpaired_surrogate())?),
        }
    }
    Some(bytes)
}

fn invalid(reason: &str, name: String) -> DomainError {
    DomainError::invalid_name(reason).with_details([("name", name.into())])
}
