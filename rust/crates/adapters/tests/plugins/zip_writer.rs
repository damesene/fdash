//! Writes small ZIP files for the tests.

use std::io::Write as _;

use flate2::write::DeflateEncoder;
use flate2::{Compression, Crc};

/// One entry of a test archive: a file or, with a trailing `/`, a folder.
#[derive(Debug, Clone, Default)]
pub(crate) struct Entry {
    name: String,
    content: Vec<u8>,
    deflate: bool,
    mode: Option<u32>,
    declared_size: Option<u32>,
}

/// A stored entry with a text.
pub(crate) fn entry(name: &str, content: &str) -> Entry {
    file(name, content.into())
}

/// A stored entry.
pub(crate) fn file(name: &str, content: Vec<u8>) -> Entry {
    Entry {
        name: name.to_owned(),
        content,
        ..Entry::default()
    }
}

impl Entry {
    pub(crate) fn deflated(self) -> Self {
        Self {
            deflate: true,
            ..self
        }
    }

    /// Unix mode in the external attributes (a link: `0o120777`).
    pub(crate) fn mode(self, mode: u32) -> Self {
        let mode = Some(mode);
        Self { mode, ..self }
    }

    /// The size written in the headers instead of the real one (a lying entry).
    pub(crate) fn declared_size(self, size: u32) -> Self {
        let declared_size = Some(size);
        Self {
            declared_size,
            ..self
        }
    }
}

fn numbers(short: &[u16], long: &[u32], names: &[u16]) -> Vec<u8> {
    let short = short.iter().flat_map(|number| number.to_le_bytes());
    let long = long.iter().flat_map(|number| number.to_le_bytes());
    let names = names.iter().flat_map(|number| number.to_le_bytes());
    short.chain(long).chain(names).collect()
}

fn length(bytes: &[u8]) -> u32 {
    bytes.len().try_into().unwrap()
}

/// A small zip archive; names are written with the UTF-8 flag.
pub(crate) fn zip(entries: &[Entry]) -> Vec<u8> {
    let (mut archive, mut directory) = (Vec::new(), Vec::new());
    for entry in entries {
        let data = if entry.deflate {
            let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
            encoder.write_all(&entry.content).unwrap();
            encoder.finish().unwrap()
        } else {
            entry.content.clone()
        };
        let mut crc = Crc::new();
        crc.update(&entry.content);
        let size = entry.declared_size.unwrap_or(length(&entry.content));
        let sizes = [crc.sum(), length(&data), size];
        let name = entry.name.as_bytes();
        let name_length = u16::try_from(name.len()).unwrap();
        let folder_mode = if entry.name.ends_with('/') {
            0o40_755
        } else {
            0o100_644
        };
        let mode = entry.mode.unwrap_or(folder_mode);
        // Version needed, flags, method, time and date.
        let common = [20, 0x800, if entry.deflate { 8 } else { 0 }, 0, 0];
        let offset = length(&archive);
        archive.extend(b"PK\x03\x04");
        archive.extend(numbers(&common, &sizes, &[name_length, 0]));
        archive.extend([name, &data].concat());
        directory.extend(b"PK\x01\x02");
        directory.extend(0x031e_u16.to_le_bytes());
        // Lengths of the name, extra field and comment, then the disk and the internal attributes.
        directory.extend(numbers(&common, &sizes, &[name_length, 0, 0, 0, 0]));
        directory.extend(numbers(&[], &[mode << 16, offset], &[]));
        directory.extend(name);
    }
    let count = u16::try_from(entries.len()).unwrap();
    let place = [length(&directory), length(&archive)];
    archive.extend(directory);
    archive.extend(b"PK\x05\x06");
    archive.extend(numbers(&[0, 0, count, count], &place, &[0]));
    archive
}
