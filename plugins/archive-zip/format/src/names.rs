//! Entry names and the path segments they stand for.

use std::borrow::Cow;

use crate::cp437::decode_cp437;
use crate::segment::Segment;

/// General purpose flag bit 11: the name and comment are UTF-8.
pub(crate) const FLAG_UTF8: u16 = 0x0800;

/// The deepest path and the longest name in it that are taken: a name of 65,535 bytes could stand for 32,768 folders,
/// and fdash knows no longer names.
const MAX_SEGMENTS: usize = 1000;
const MAX_SEGMENT_BYTES: usize = 4096;

/// An entry name split into path segments.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodedName {
    pub segments: Vec<Segment>,
    /// The name ends with `/`.
    pub is_directory: bool,
    /// Absolute, drive-relative, empty, too long, too deep, or containing `..` or NUL: never extract it.
    pub is_unsafe: bool,
}

/// The Info-ZIP Unicode Path extra field: a UTF-8 name and the CRC-32 of the raw name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UnicodePath<'a> {
    pub name_crc32: u32,
    pub name: &'a [u8],
}

/// Decodes a raw entry name: UTF-8 when flag bit 11 is set, else the Unicode Path extra field when its CRC matches,
/// else valid UTF-8 as UTF-8, else IBM437. A segment that is not valid UTF-8 keeps its raw bytes.
pub fn decode_entry_name(raw: &[u8], flags: u16, unicode: Option<UnicodePath<'_>>) -> DecodedName {
    let unicode = unicode.filter(|path| {
        flags & FLAG_UTF8 == 0
            && crc32fast::hash(raw) == path.name_crc32
            && str::from_utf8(path.name).is_ok()
    });
    let bytes = unicode.map_or(raw, |path| path.name);
    let cp437 = flags & FLAG_UTF8 == 0 && str::from_utf8(bytes).is_err();

    let mut is_unsafe = bytes.first() == Some(&b'/') || bytes.contains(&0);
    let mut segments = Vec::new();
    for part in bytes.split(|byte| *byte == b'/') {
        match part {
            b"" | b"." => continue,
            b".." => is_unsafe = true,
            _ => is_unsafe |= part.len() > MAX_SEGMENT_BYTES,
        }
        segments.push(if cp437 {
            Segment::Text(decode_cp437(part).into())
        } else {
            Segment::from_bytes(part)
        });
    }
    is_unsafe |= segments.len() > MAX_SEGMENTS;
    is_unsafe |= match segments.first() {
        None => true,
        Some(Segment::Text(first)) => {
            matches!(first.as_bytes(), [drive, b':', ..] if drive.is_ascii_alphabetic())
        }
        Some(Segment::Bytes(_)) => false,
    };
    DecodedName {
        segments,
        is_directory: bytes.last() == Some(&b'/'),
        is_unsafe,
    }
}

/// Why segments cannot become an entry name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NameError(pub Cow<'static, str>);

/// The raw name to write for `segments`: UTF-8 text, `Bytes` verbatim.
pub fn encode_entry_name(segments: &[Segment], is_directory: bool) -> Result<Vec<u8>, NameError> {
    let mut name = Vec::new();
    for (index, segment) in segments.iter().enumerate() {
        let bytes = segment.to_bytes().ok_or(NameError(Cow::Borrowed(
            "A bytes path segment is not valid base64",
        )))?;
        let changes_path = matches!(bytes.as_slice(), b"" | b"." | b"..");
        if changes_path || bytes.iter().any(|byte| matches!(byte, b'/' | 0)) {
            return Err(NameError(Cow::Borrowed(
                "A path segment is empty, '.', '..' or contains '/' or NUL",
            )));
        }
        if index > 0 {
            name.push(b'/');
        }
        name.extend_from_slice(&bytes);
    }
    if is_directory && !segments.is_empty() {
        name.push(b'/');
    }
    Ok(name)
}
