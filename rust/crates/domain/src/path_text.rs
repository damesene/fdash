//! Counterpart of `packages/domain/src/vfs-path.ts`, the text form of paths.

use std::fmt::{self, Write as _};

use crate::entry_name::EntryName;
use crate::errors::DomainError;
use crate::ids::{ProviderId, RootId};
use crate::vfs_path::{MAX_MOUNT_DEPTH, MountSpec, VfsPath, too_deep};

const MOUNT_SEPARATOR: &str = "//";

impl VfsPath {
    /// Parses a path relative to a configured root (`/Movies/a`, the text form without the root id).
    /// Must start with `/`; `/` alone is the root. Empty segments, `.` and `..` are rejected rather
    /// than normalised.
    pub fn parse(root_id: RootId, text: &str) -> Result<Self, DomainError> {
        Self::root(root_id).resolve_text(text)
    }

    /// Parses the full text form, mounts included (`/media/a.zip//acme-zip.zip:/x`).
    pub fn parse_text(text: &str) -> Result<Self, DomainError> {
        parse_at_depth(text, 0)
    }

    /// Parses `/a/b` (canonical text form) relative to this path's root.
    pub fn resolve_text(&self, text: &str) -> Result<Self, DomainError> {
        let Some(inner) = text.strip_prefix('/') else {
            return Err(with_path(
                DomainError::validation("Path must start with '/'"),
                text,
            ));
        };
        if inner.is_empty() {
            return Ok(self.root_path());
        }
        let segments = inner
            .split('/')
            .map(decode_segment)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| with_path(DomainError::invalid_name(error.message), text))?;
        Ok(self.with_segments(segments))
    }

    /// `/a/b` with escaped names, relative to the root or mount directory (`/` for that directory).
    pub fn path_text(&self) -> String {
        if self.is_root() {
            "/".to_owned()
        } else {
            format!("{}", Segments(self.segments()))
        }
    }
}

/// Text form for display and URLs: `/media/a/b`, in a mount `/media/a.zip//acme-zip.zip:/x`.
impl fmt::Display for VfsPath {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.mount().is_none() {
            return write!(
                formatter,
                "/{}{}",
                self.root_id(),
                Segments(self.segments())
            );
        }
        write!(formatter, "{}:", self.root_key())?;
        if self.is_root() {
            formatter.write_char('/')
        } else {
            write!(formatter, "{}", Segments(self.segments()))
        }
    }
}

/// `/a/b`, nothing for no segments.
struct Segments<'a>(&'a [EntryName]);

impl fmt::Display for Segments<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.iter().try_for_each(|name| {
            formatter.write_char('/')?;
            write_segment(name, formatter)
        })
    }
}

/// Percent-encodes what would make the text form ambiguous or unreadable: `%`, `/`, `:`, control
/// characters, and bytes that are not UTF-8. Other Unicode stays literal.
pub fn encode_segment(name: &EntryName) -> String {
    let mut text = String::with_capacity(name.as_bytes().len());
    // Writing to a `String` cannot fail.
    let _ = write_segment(name, &mut text);
    text
}

fn write_segment(name: &EntryName, out: &mut dyn fmt::Write) -> fmt::Result {
    for chunk in name.as_bytes().utf8_chunks() {
        let mut rest = chunk.valid();
        while let Some((plain, special)) = rest
            .find(is_encoded)
            .and_then(|at| rest.split_at_checked(at))
        {
            out.write_str(plain)?;
            let mut characters = special.chars();
            if let Some(character) = characters.next() {
                write!(out, "%{:02X}", u32::from(character))?;
            }
            rest = characters.as_str();
        }
        out.write_str(rest)?;
        for byte in chunk.invalid() {
            write!(out, "%{byte:02X}")?;
        }
    }
    Ok(())
}

fn is_encoded(character: char) -> bool {
    matches!(character, '%' | '/' | ':') || character.is_ascii_control()
}

/// Inverse of [`encode_segment`]. Only the canonical spelling is accepted (C-29): exactly what
/// `encode_segment` produces, so `a%3Ab` but not `a:b`, `%3a`, `%41` or `%C3%A9` for `é`. One name
/// has one text, which keeps URLs, cache keys and comparisons unambiguous.
pub fn decode_segment(text: &str) -> Result<EntryName, DomainError> {
    let mut parts = text.split('%');
    let mut bytes = parts.next().unwrap_or_default().as_bytes().to_vec();
    for part in parts {
        let escape = part.as_bytes().split_at_checked(2);
        let Some((byte, rest)) = escape.and_then(|(hex, rest)| Some((hex_byte(hex)?, rest))) else {
            return Err(DomainError::invalid_name("Invalid percent escape"));
        };
        bytes.push(byte);
        bytes.extend_from_slice(rest);
    }
    let name = EntryName::from_bytes(&bytes)?;
    let expected = encode_segment(&name);
    if expected == text {
        return Ok(name);
    }
    Err(
        DomainError::invalid_name("Name is not in canonical text form")
            .with_details([("expected", expected.into())]),
    )
}

fn hex_byte(digits: &[u8]) -> Option<u8> {
    digits.iter().try_fold(0, |value, digit| {
        let digit = char::from(*digit).to_digit(16)?;
        Some(value << 4 | u8::try_from(digit).ok()?)
    })
}

fn parse_at_depth(text: &str, depth: usize) -> Result<VfsPath, DomainError> {
    let Some((source, mounted)) = text.rsplit_once(MOUNT_SEPARATOR) else {
        return parse_in_root(text);
    };
    if depth >= MAX_MOUNT_DEPTH {
        return Err(too_deep());
    }
    let Some((provider, inner)) = mounted.split_once(':') else {
        return Err(DomainError::validation(
            "Mounted path must look like 'source//provider:/path'",
        ));
    };
    let mount = MountSpec {
        source: parse_at_depth(source, depth + 1)?,
        provider_id: ProviderId::parse(provider)?,
    };
    VfsPath::mount_root(mount)?.resolve_text(inner)
}

/// `/rootId` or `/rootId/a/b` (no trailing `/`, so a root has one text).
fn parse_in_root(text: &str) -> Result<VfsPath, DomainError> {
    let Some(inner) = text.strip_prefix('/').filter(|inner| !inner.is_empty()) else {
        let error = DomainError::validation("Path must look like '/rootId/path'");
        return Err(with_path(error, text));
    };
    let slash = inner.find('/').unwrap_or(inner.len());
    let (root_id, rest) = inner.split_at_checked(slash).unwrap_or((inner, ""));
    let root = VfsPath::root(RootId::parse(root_id)?);
    match rest {
        "" => Ok(root),
        "/" => Err(with_path(
            DomainError::invalid_name("Path must not end with '/'"),
            text,
        )),
        _ => root.resolve_text(rest),
    }
}

fn with_path(error: DomainError, text: &str) -> DomainError {
    error.with_details([("path", text.into())])
}
