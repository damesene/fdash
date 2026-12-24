//! Counterpart of `packages/adapters-node/src/plugins/package/zip-extract.ts`.

#![expect(
    clippy::disallowed_methods,
    reason = "runs on a thread for file work (`run_blocking`)"
)]

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{Read as _, Write as _};
use std::path::Path;

use fdash_domain::{DomainError, DomainErrorCode, EntryName, NameCharset, NameRules, name_problem};
use fdash_json::Json;
use flate2::Crc;
use flate2::read::DeflateDecoder;

use super::PackageError;

/// What a plugin package may hold (decisions log "M5 L4: plugin package limits").
#[derive(Debug, Clone, Copy)]
pub struct ZipLimits {
    pub max_entries: usize,
    /// Sum of the unpacked sizes of all files.
    pub max_total_bytes: u64,
}

const END_OF_CENTRAL_DIRECTORY: u32 = 0x0605_4b50;
const CENTRAL_FILE_HEADER: u32 = 0x0201_4b50;
const LOCAL_FILE_HEADER: u32 = 0x0403_4b50;
const END_RECORD_SIZE: usize = 22;
const MAX_COMMENT: usize = 0xffff;
const FLAG_ENCRYPTED: u16 = 0x1;
const FLAG_UTF8: u16 = 0x800;
const METHOD_STORED: u16 = 0;
const METHOD_DEFLATED: u16 = 8;
const S_IFMT: u32 = 0o170_000;
const S_IFLNK: u32 = 0o120_000;

fn invalid(message: &str) -> DomainError {
    let message = format!("The package is not a valid plugin archive: {message}");
    DomainError::new(DomainErrorCode::ValidationError, message)
}

fn invalid_entry(message: &str, name: impl Into<Json>) -> DomainError {
    invalid(message).with_details([("name", name.into())])
}

struct ZipEntry {
    /// The checked path below the target folder, `/`-separated.
    path: String,
    is_folder: bool,
    method: u16,
    crc: u32,
    compressed_size: usize,
    size: u64,
    local_offset: usize,
}

/// Unpacks a plugin package (a zip, brief 8.2) into the empty folder `target`. Plugin packages are
/// small, so the archive is read whole; every entry is checked before anything is written: no absolute
/// or `..` paths, no names Windows cannot store, no links, no encryption, no Zip64, at most `limits`
/// entries and bytes. Each file's size
/// and CRC-32 are checked before it is written; a failure leaves a partly written `target` that the
/// caller removes.
pub fn extract_zip(archive: &Path, target: &Path, limits: ZipLimits) -> Result<(), PackageError> {
    let data = fs::read(archive)?;
    for entry in read_central_directory(&data, limits)? {
        let path = target.join(&entry.path);
        if entry.is_folder {
            fs::create_dir_all(path)?;
            continue;
        }
        let content = entry_content(&data, &entry)?;
        if let Some(folder) = path.parent() {
            fs::create_dir_all(folder)?;
        }
        File::create_new(path)?.write_all(&content)?;
    }
    Ok(())
}

/// A little-endian number in a file, or that the file is damaged there.
fn number<const SIZE: usize>(data: &[u8], at: usize) -> Option<[u8; SIZE]> {
    data.get(at..)?.first_chunk().copied()
}

fn u16_at(data: &[u8], at: usize) -> Result<u16, DomainError> {
    let bytes = number(data, at).ok_or_else(damaged)?;
    Ok(u16::from_le_bytes(bytes))
}

fn u32_at(data: &[u8], at: usize) -> Result<u32, DomainError> {
    let bytes = number(data, at).ok_or_else(damaged)?;
    Ok(u32::from_le_bytes(bytes))
}

/// A size or an offset. It always fits: fdash runs on 64-bit systems.
fn size_at(data: &[u8], at: usize) -> Result<usize, DomainError> {
    usize::try_from(u32_at(data, at)?).map_err(|_| damaged())
}

fn damaged() -> DomainError {
    invalid("a damaged entry")
}

fn read_central_directory(data: &[u8], limits: ZipLimits) -> Result<Vec<ZipEntry>, DomainError> {
    let end = find_end_record(data).ok_or_else(|| invalid("no end of central directory"))?;
    let count = u16_at(data, end + 10)?;
    let size = size_at(data, end + 12)?;
    let offset = size_at(data, end + 16)?;
    if count == 0xffff || offset == 0xffff_ffff {
        return Err(invalid("Zip64 archives are not supported"));
    }
    if usize::from(count) > limits.max_entries {
        let limit = limits.max_entries;
        return Err(invalid(&format!("more than {limit} entries")));
    }
    if offset + size > end {
        return Err(invalid("the central directory is out of range"));
    }
    // Nothing of the directory lies behind its end.
    let directory = data.get(..end).unwrap_or(data);
    let mut entries = Vec::new();
    let mut names = HashSet::new();
    let mut total = 0;
    let mut at = offset;
    for _ in 0..count {
        let (entry, next) = read_entry(directory, at)?;
        // Compared case-folded: names that differ only in case are one file on a case-insensitive
        // filesystem (M5-24).
        if !names.insert(entry.path.to_lowercase()) {
            return Err(invalid_entry("an entry appears twice", entry.path));
        }
        total += entry.size;
        if total > limits.max_total_bytes {
            let limit = limits.max_total_bytes;
            return Err(invalid(&format!("more than {limit} bytes unpacked")));
        }
        entries.push(entry);
        at = next;
    }
    if let Some(clash) = file_used_as_folder(&entries) {
        return Err(invalid_entry("an entry is both a file and a folder", clash));
    }
    Ok(entries)
}

/// The entry of the central directory at an offset, and the offset of the next one.
fn read_entry(directory: &[u8], at: usize) -> Result<(ZipEntry, usize), DomainError> {
    if u32_at(directory, at)? != CENTRAL_FILE_HEADER {
        return Err(damaged());
    }
    let flags = u16_at(directory, at + 8)?;
    let name_length = usize::from(u16_at(directory, at + 28)?);
    let name_end = at + 46 + name_length;
    let name = directory.get(at + 46..name_end).ok_or_else(damaged)?;
    let name = decode_name(name, flags & FLAG_UTF8 != 0);
    let refused = |message| invalid_entry(message, name.map_or(Json::Null, Into::into));
    if flags & FLAG_ENCRYPTED != 0 {
        return Err(refused("encrypted entries are not supported"));
    }
    if (u32_at(directory, at + 38)? >> 16) & S_IFMT == S_IFLNK {
        return Err(refused("links are not allowed"));
    }
    let path = name.and_then(safe_path);
    let path = path.ok_or_else(|| refused("an entry name is not a safe relative path"))?;
    if !path.split('/').all(is_portable) {
        return Err(refused("an entry name cannot be stored on Windows"));
    }
    let entry = ZipEntry {
        path: path.to_owned(),
        is_folder: name.is_some_and(|name| name.ends_with('/')),
        method: u16_at(directory, at + 10)?,
        crc: u32_at(directory, at + 16)?,
        compressed_size: size_at(directory, at + 20)?,
        size: u32_at(directory, at + 24)?.into(),
        local_offset: size_at(directory, at + 42)?,
    };
    let extra = usize::from(u16_at(directory, at + 30)?);
    let comment = usize::from(u16_at(directory, at + 32)?);
    Ok((entry, name_end + extra + comment))
}

fn find_end_record(data: &[u8]) -> Option<usize> {
    let highest = data.len().checked_sub(END_RECORD_SIZE)?;
    let lowest = highest.saturating_sub(MAX_COMMENT);
    let marker = END_OF_CENTRAL_DIRECTORY.to_le_bytes();
    (lowest..=highest)
        .rev()
        .find(|at| number(data, *at) == Some(marker))
}

/// Names without the UTF-8 flag are accepted only in ASCII, where every code page agrees.
fn decode_name(bytes: &[u8], is_utf8: bool) -> Option<&str> {
    let is_known = is_utf8 || bytes.is_ascii();
    let name = std::str::from_utf8(bytes).ok().filter(|_| is_known)?;
    // As Node's decoder does.
    Some(name.strip_prefix('\u{feff}').unwrap_or(name))
}

/// The path without a closing `/`, or `None` for anything that could leave the target folder.
fn safe_path(name: &str) -> Option<&str> {
    let path = name.strip_suffix('/').unwrap_or(name);
    let is_strange = |char: char| char == '\\' || char == ':' || char.is_control();
    let is_safe = |segment: &str| !matches!(segment, "" | "." | "..");
    (!path.contains(is_strange) && path.split('/').all(is_safe)).then_some(path)
}

/// Whether every system stores the name as it is given. A plugin must run on each, and Windows would drop a
/// dot or space at the end without a word and write `NUL` to nowhere.
fn is_portable(name: &str) -> bool {
    let windows = NameRules {
        charset: NameCharset::Windows,
        requires_utf8: true,
        max_length: 255,
    };
    EntryName::parse(name).is_ok_and(|name| name_problem(&name, &windows).is_none())
}

fn entry_content(data: &[u8], entry: &ZipEntry) -> Result<Vec<u8>, DomainError> {
    let name = &*entry.path;
    let refused = |message| invalid_entry(message, name);
    let at = entry.local_offset;
    if u32_at(data, at).ok() != Some(LOCAL_FILE_HEADER) {
        return Err(refused("a damaged entry"));
    }
    let start = at + 30 + usize::from(u16_at(data, at + 26)?) + usize::from(u16_at(data, at + 28)?);
    let stored = data.get(start..start + entry.compressed_size);
    let stored = stored.ok_or_else(|| refused("a damaged entry"))?;
    let content = match entry.method {
        METHOD_STORED => stored.to_vec(),
        METHOD_DEFLATED => {
            let mut content = Vec::new();
            // The declared size bounds the output, so a small entry cannot unpack into a huge one.
            let mut unpacked = DeflateDecoder::new(stored).take(entry.size + 1);
            let read = unpacked.read_to_end(&mut content);
            read.map_err(|_| refused("an entry cannot be unpacked"))?;
            content
        }
        method => {
            let message = "an entry uses an unsupported compression method";
            let details = [("name", name.into()), ("method", u32::from(method).into())];
            return Err(invalid(message).with_details(details));
        }
    };
    let mut crc = Crc::new();
    crc.update(&content);
    if u64::try_from(content.len()).ok() != Some(entry.size) || crc.sum() != entry.crc {
        return Err(refused("an entry is damaged (size or checksum)"));
    }
    Ok(content)
}

/// A file entry another entry lies below (`a` and `a/b`), case-folded.
fn file_used_as_folder(entries: &[ZipEntry]) -> Option<&str> {
    let mut folders = HashSet::new();
    for entry in entries {
        let path = entry.path.to_lowercase();
        for (end, _) in path.match_indices('/') {
            folders.extend(path.get(..end).map(ToOwned::to_owned));
        }
    }
    let file = entries
        .iter()
        .find(|entry| !entry.is_folder && folders.contains(&entry.path.to_lowercase()));
    file.map(|file| &*file.path)
}
