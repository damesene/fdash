//! Which names a root's file system can store, why it refuses one, and a name that it takes instead.

use std::borrow::Cow;

use crate::entry_name::{EntryName, Piece, pieces};

/// Which names a root's file system can store (G45), a root capability. A name that breaks them is
/// found in a job's scan phase, before any byte is written, instead of failing one item into the
/// copy. Names are never changed silently: the user chooses to skip the item or to use the
/// [`safe_name`] suggestion.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NameRules {
    pub charset: NameCharset,
    /// The root stores only names whose bytes are valid UTF-8.
    pub requires_utf8: bool,
    /// The longest name: in UTF-8 bytes on `posix`, in UTF-16 code units on `windows`.
    pub max_length: usize,
}

text_enum! {
    NameCharset {
        /// Only `/` is refused.
        Posix = "posix",
        /// NTFS, FAT, SMB shares, a Linux mount of one: the characters `< > : " / \ | ? *` and U+0001 to
        /// U+001F, the device names ([`is_windows_device_name`]) and a trailing dot or space.
        Windows = "windows",
    }
}

text_enum! {
    /// Why a root cannot store a name.
    NameProblem {
        NotUtf8 = "notUtf8",
        ReservedCharacter = "reservedCharacter",
        ReservedName = "reservedName",
        TrailingDotOrSpace = "trailingDotOrSpace",
        TooLong = "tooLong",
    }
}

/// The longest extension kept when a long name is shortened, in UTF-16 units without its dot.
const KEPT_EXTENSION: usize = 16;
const REPLACEMENT: u8 = b'_';

/// Whether Windows reserves `name` for a device, with or without an extension: `CON`, `PRN`, `AUX`,
/// `NUL`, `COM0` to `COM9`, `LPT0` to `LPT9` and their superscript forms `COM¹` to `LPT³`. The one rule
/// the job's name scan and the local file system adapter share (G45), so a name the scan passes is
/// never refused mid-copy.
pub fn is_windows_device_name(name: &[u8]) -> bool {
    let stem = name.split(|byte| *byte == b'.').next().unwrap_or_default();
    let is_word =
        |word: &[u8], words: &[&[u8]]| words.iter().any(|known| word.eq_ignore_ascii_case(known));
    if is_word(stem, &[b"con", b"prn", b"aux", b"nul"]) {
        return true;
    }
    stem.split_at_checked(3).is_some_and(|(port, number)| {
        let numbered = match number {
            [digit] => digit.is_ascii_digit(),
            _ => ["¹", "²", "³"]
                .iter()
                .any(|superscript| superscript.as_bytes() == number),
        };
        numbered && is_word(port, &[b"com", b"lpt"])
    })
}

/// The first reason `rules` refuse `name`, or `None` when the root can store it.
pub fn name_problem(name: &EntryName, rules: &NameRules) -> Option<NameProblem> {
    let bytes = name.as_bytes();
    if rules.requires_utf8 && name.has_escaped_bytes() {
        return Some(NameProblem::NotUtf8);
    }
    if bytes.iter().any(|byte| is_reserved(*byte, rules.charset)) {
        return Some(NameProblem::ReservedCharacter);
    }
    if rules.charset == NameCharset::Windows {
        if is_windows_device_name(bytes) {
            return Some(NameProblem::ReservedName);
        }
        if bytes.last().is_some_and(|byte| is_dot_or_space(*byte)) {
            return Some(NameProblem::TrailingDotOrSpace);
        }
    }
    (length(bytes, rules.charset) > rules.max_length).then_some(NameProblem::TooLong)
}

/// A name close to `name` that `rules` accept, offered to the user (never applied without asking):
/// refused characters and bytes that are not UTF-8 become `_`, a device name gets a leading `_`,
/// trailing dots and spaces become `_`, and a long name is shortened before its extension. A name the
/// rules accept is returned as it is.
pub fn safe_name(name: &EntryName, rules: &NameRules) -> EntryName {
    if name_problem(name, rules).is_none() {
        return name.clone();
    }
    let mut bytes = Vec::with_capacity(name.as_bytes().len() + 1);
    for chunk in name.as_bytes().utf8_chunks() {
        bytes.extend_from_slice(chunk.valid().as_bytes());
        for byte in chunk.invalid() {
            bytes.push(if rules.requires_utf8 {
                REPLACEMENT
            } else {
                *byte
            });
        }
    }
    for byte in &mut bytes {
        if is_reserved(*byte, rules.charset) {
            *byte = REPLACEMENT;
        }
    }
    let windows = rules.charset == NameCharset::Windows;
    if windows {
        replace_trailing(&mut bytes);
        if is_windows_device_name(&bytes) {
            bytes.insert(0, REPLACEMENT);
        }
    }
    let mut short = fit(&bytes, rules);
    // Shortening may leave a device name (`CONSOLE.txt` cut to `CON.txt`).
    if windows && is_windows_device_name(&short) {
        short.insert(0, REPLACEMENT);
        short = fit(&short, rules);
    }
    EntryName::from_bytes(&short).unwrap_or_else(|_| name.clone())
}

/// Shortens a name, without leaving an end or a whole name (`.`, `..`) that cannot be stored.
fn fit(name: &[u8], rules: &NameRules) -> Vec<u8> {
    let mut short = shorten(name, rules).into_owned();
    if rules.charset == NameCharset::Windows || matches!(*short, [b'.'] | [b'.', b'.']) {
        replace_trailing(&mut short);
    }
    short
}

/// Cuts the stem until the name fits; never splits a character. A short extension is kept when the
/// first character of the stem fits with it. Where not even one character fits, `_` stands for it.
fn shorten<'a>(name: &'a [u8], rules: &NameRules) -> Cow<'a, [u8]> {
    let total = length(name, rules.charset);
    if total <= rules.max_length {
        return Cow::Borrowed(name);
    }
    let extension = kept_extension(name)
        .filter(|extension| {
            let first = pieces(name).next();
            let first = first.map_or(0, |piece| piece_length(piece, rules.charset));
            first + length(extension, rules.charset) <= rules.max_length
        })
        .unwrap_or_default();
    let stem = name.strip_suffix(extension).unwrap_or(name);
    let mut room = rules.max_length - length(extension, rules.charset);
    let kept: usize = pieces(stem)
        .take_while(|piece| {
            let left = room.checked_sub(piece_length(*piece, rules.charset));
            room = left.unwrap_or(0);
            left.is_some()
        })
        .map(Piece::len_utf8)
        .sum();
    match stem.get(..kept) {
        Some(stem) if kept > 0 => Cow::Owned([stem, extension].concat()),
        _ => Cow::Owned(vec![REPLACEMENT]),
    }
}

/// The last dot and what follows it, when that is short and not the whole name.
fn kept_extension(name: &[u8]) -> Option<&[u8]> {
    let dot = name
        .iter()
        .rposition(|byte| *byte == b'.')
        .filter(|at| *at > 0)?;
    let extension = name.get(dot..)?;
    let length = length(extension, NameCharset::Windows) - 1;
    (1..=KEPT_EXTENSION).contains(&length).then_some(extension)
}

fn replace_trailing(name: &mut [u8]) {
    for byte in name
        .iter_mut()
        .rev()
        .take_while(|byte| is_dot_or_space(**byte))
    {
        *byte = REPLACEMENT;
    }
}

fn is_dot_or_space(byte: u8) -> bool {
    matches!(byte, b'.' | b' ')
}

/// Every reserved character is ASCII, so it is also a byte that occurs in no other character.
fn is_reserved(byte: u8, charset: NameCharset) -> bool {
    match charset {
        NameCharset::Posix => byte == b'/',
        NameCharset::Windows => matches!(
            byte,
            0x01..=0x1f | b'<' | b'>' | b':' | b'"' | b'/' | b'\\' | b'|' | b'?' | b'*'
        ),
    }
}

fn length(name: &[u8], charset: NameCharset) -> usize {
    match charset {
        NameCharset::Posix => name.len(),
        NameCharset::Windows => pieces(name).map(Piece::len_utf16).sum(),
    }
}

fn piece_length(piece: Piece, charset: NameCharset) -> usize {
    match charset {
        NameCharset::Posix => piece.len_utf8(),
        NameCharset::Windows => piece.len_utf16(),
    }
}
