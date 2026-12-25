//! The header of an image from its first bytes, without decoding pixels (`image-header.ts`).

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Jpeg,
    Png,
    Webp,
}

#[derive(Debug, Clone, Copy)]
pub struct Header {
    pub format: Format,
    pub width: u32,
    pub height: u32,
    /// EXIF orientation 1 to 8 (1: as stored).
    pub orientation: u16,
    /// Offset and length of the EXIF thumbnail in the file.
    pub thumbnail: Option<(usize, usize)>,
}

fn part<const N: usize>(bytes: &[u8], at: usize) -> Option<[u8; N]> {
    bytes.get(at..at.checked_add(N)?)?.try_into().ok()
}

fn be16(bytes: &[u8], at: usize) -> Option<u16> {
    part(bytes, at).map(u16::from_be_bytes)
}

fn be32(bytes: &[u8], at: usize) -> Option<u32> {
    part(bytes, at).map(u32::from_be_bytes)
}

fn le32(bytes: &[u8], at: usize) -> Option<u32> {
    part(bytes, at).map(u32::from_le_bytes)
}

fn le24(bytes: &[u8], at: usize) -> Option<u32> {
    part(bytes, at).map(|[a, b, c]| u32::from_le_bytes([a, b, c, 0]))
}

/// The image format by its signature.
pub fn sniff(head: &[u8]) -> Option<Format> {
    if head.starts_with(b"\xff\xd8\xff") {
        Some(Format::Jpeg)
    } else if head.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(Format::Png)
    } else {
        (head.starts_with(b"RIFF") && part(head, 8)? == *b"WEBP").then_some(Format::Webp)
    }
}

pub fn read(head: &[u8]) -> Option<Header> {
    let plain = |format, width, height| Header {
        format,
        width,
        height,
        orientation: 1,
        thumbnail: None,
    };
    let header = match sniff(head)? {
        Format::Jpeg => jpeg(head)?,
        Format::Png => {
            (part(head, 12)? == *b"IHDR").then_some(())?;
            plain(Format::Png, be32(head, 16)?, be32(head, 20)?)
        }
        Format::Webp => {
            let (width, height) = match &part::<4>(head, 12)? {
                b"VP8 " => {
                    (part(head, 23)? == [0x9d, 0x01, 0x2a]).then_some(())?;
                    let size = le32(head, 26)?;
                    (size & 0x3fff, (size >> 16) & 0x3fff)
                }
                b"VP8L" => {
                    (*head.get(20)? == 0x2f).then_some(())?;
                    let bits = le32(head, 21)?;
                    ((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1)
                }
                b"VP8X" => (le24(head, 24)? + 1, le24(head, 27)? + 1),
                _ => return None,
            };
            plain(Format::Webp, width, height)
        }
    };
    (header.width > 0 && header.height > 0).then_some(header)
}

/// The EXIF orientation of a whole PNG or WebP file, whose EXIF data can lie behind the picture.
pub fn late_orientation(file: &[u8], format: Format) -> Option<u16> {
    // Where the first chunk begins, where the length and the data are in it, and what is behind the data.
    let (mut at, name, around) = match format {
        Format::Jpeg => return None,
        Format::Png => (8, b"eXIf", 12),
        Format::Webp => (12, b"EXIF", 8),
    };
    loop {
        let png = format == Format::Png;
        let (length_at, name_at) = if png { (at, at + 4) } else { (at + 4, at) };
        let length = if png {
            be32(file, length_at)
        } else {
            le32(file, length_at)
        }?;
        let length = usize::try_from(length).ok()?;
        if part(file, name_at)? == *name {
            let data = file.get(at + 8..(at + 8).checked_add(length)?)?;
            // Some programs write the name of JPEG's segment before it.
            let tiff = data.strip_prefix(b"Exif\0\0").unwrap_or(data);
            return Some(read_exif(tiff, 0, tiff.len())?.0);
        }
        // Chunks of WebP have an even length.
        let padding = if png { 0 } else { length % 2 };
        at = at.checked_add(length)?.checked_add(around + padding)?;
    }
}

fn jpeg(head: &[u8]) -> Option<Header> {
    let mut at = 2;
    let mut exif = (1, None);
    loop {
        (*head.get(at)? == 0xff).then_some(())?;
        let marker = *head.get(at + 1)?;
        if marker == 0xff {
            at += 1;
            continue;
        }
        let length = usize::from(be16(head, at + 2)?);
        (length >= 2).then_some(())?;
        match marker {
            0xe1 if head.get(at + 4..at + 10) == Some(b"Exif\0\0") => {
                exif = read_exif(head, at + 10, at + 2 + length).unwrap_or(exif);
            }
            0xc0..=0xcf if !matches!(marker, 0xc4 | 0xc8 | 0xcc) => {
                let (height, width) = (be16(head, at + 5)?.into(), be16(head, at + 7)?.into());
                return Some(Header {
                    format: Format::Jpeg,
                    width,
                    height,
                    orientation: exif.0,
                    thumbnail: exif.1,
                });
            }
            0xda => return None,
            _ => {}
        }
        at += 2 + length;
    }
}

/// Orientation (IFD0 0x0112) and the thumbnail (IFD1 0x0201, 0x0202) of the TIFF structure from `start` to `end`.
/// A directory or thumbnail that reaches past the end counts as missing.
fn read_exif(bytes: &[u8], start: usize, end: usize) -> Option<(u16, Option<(usize, usize)>)> {
    let little = match bytes.get(start..start + 2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let u16_at = |at| {
        let raw = part(bytes, start + at)?;
        Some(if little {
            u16::from_le_bytes(raw)
        } else {
            u16::from_be_bytes(raw)
        })
    };
    let offset = |at| {
        let raw = part(bytes, start + at)?;
        let value = if little {
            u32::from_le_bytes(raw)
        } else {
            u32::from_be_bytes(raw)
        };
        usize::try_from(value).ok()
    };
    let within = |at: usize, size: usize| {
        at >= 8 && at.checked_add(size).is_some_and(|last| last <= end - start)
    };
    let entries = |directory: usize| {
        let count = usize::from(u16_at(directory)?);
        within(directory, 2 + count * 12 + 4).then_some(count)
    };
    let tag = |directory: usize, wanted: u16| {
        let entry = (0..entries(directory)?)
            .rev()
            .map(|index| directory + 2 + index * 12)
            .find(|&at| u16_at(at) == Some(wanted))?;
        if u16_at(entry + 2)? == 3 {
            u16_at(entry + 8).map(usize::from)
        } else {
            offset(entry + 8)
        }
    };
    let first = offset(4).filter(|&at| within(at, 2))?;
    let orientation = tag(first, 0x0112).and_then(|value| u16::try_from(value).ok());
    let orientation = orientation
        .filter(|value| (1..=8).contains(value))
        .unwrap_or(1);
    let thumbnail = || {
        let second = offset(first + 2 + entries(first)? * 12).filter(|&at| within(at, 2))?;
        let (at, length) = (tag(second, 0x0201)?, tag(second, 0x0202)?);
        (length > 0 && within(at, length)).then_some((start + at, length))
    };
    Some((orientation, thumbnail()))
}
