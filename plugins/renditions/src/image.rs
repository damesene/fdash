//! The `image` rendition (`render-image.ts`): what is read and refused, and which bytes are decoded.

use crate::header::{self, Format, Header};

/// The header and, in camera files, the EXIF data with its thumbnail.
const HEAD: u64 = 64 * 1024;
const MAX_INPUT: u64 = 64 * 1024 * 1024;
const MAX_PIXELS: u64 = 24_000_000;
/// The core refuses the size of a larger picture; and one row of it could need all of the plugin's memory.
pub const MAX_EDGE: u32 = 65_535;
/// The most bytes of one read.
const CHUNK: u64 = 4 * 1024 * 1024;

pub enum Refusal {
    Unsupported(&'static str),
    InvalidInput(String),
}

/// What fdash asks for.
pub struct Ask {
    /// It takes WebP.
    pub webp: bool,
    pub max_edge: u32,
}

/// The file.
pub trait Source {
    type Error: From<Refusal>;
    fn size(&self) -> u64;
    /// Adds the bytes to `into`: fewer than asked for at the end of the file.
    async fn read(&self, offset: u64, length: u64, into: &mut Vec<u8>) -> Result<(), Self::Error>;
}

/// What a decoder is given.
#[cfg_attr(
    not(feature = "testing"),
    expect(dead_code, reason = "`embedded` is for the tests")
)]
pub struct Decode {
    pub input: Vec<u8>,
    pub format: Format,
    /// What its header says. A decoder that reads another size must refuse it: only this one was checked.
    pub size: (u32, u32),
    pub max_edge: u32,
    pub orientation: u16,
    /// The input is the EXIF thumbnail.
    pub embedded: bool,
}

pub trait Codec {
    type Made;
    async fn render(&self, decode: Decode) -> Result<Self::Made, String>;
}

fn over_cap(header: &Header) -> bool {
    header.width.max(header.height) > MAX_EDGE
        || u64::from(header.width) * u64::from(header.height) > MAX_PIXELS
}

/// The picture and the upright size of the photo it is of.
pub async fn render<S: Source, C: Codec>(
    source: &S,
    codec: &C,
    Ask { webp, max_edge }: Ask,
) -> Result<(C::Made, (u32, u32)), S::Error> {
    if !webp {
        return Err(Refusal::Unsupported("This plugin makes WebP renditions only").into());
    }
    if source.size() > MAX_INPUT {
        return Err(Refusal::Unsupported("The image file is too large").into());
    }
    let mut input = Vec::new();
    source.read(0, HEAD.min(source.size()), &mut input).await?;
    let mut header = header::read(&input).ok_or_else(|| {
        Refusal::InvalidInput("Not a readable JPEG, PNG or WebP image".to_owned())
    })?;
    let thumbnail = embedded(source, &input, &header, max_edge).await?;
    let embedded = thumbnail.is_some();
    let mut size = (header.width, header.height);
    if let Some((thumbnail, its_size)) = thumbnail {
        (input, size) = (thumbnail, its_size);
    } else if over_cap(&header) {
        let why = "The image has more than 24 megapixels or an edge over 65,535";
        return Err(Refusal::Unsupported(why).into());
    } else {
        read_rest(source, &mut input).await?;
        if let Some(orientation) = header::late_orientation(&input, header.format) {
            header.orientation = orientation;
        }
    }
    let decode = Decode {
        input,
        format: header.format,
        size,
        max_edge,
        orientation: header.orientation,
        embedded,
    };
    let made = codec
        .render(decode)
        .await
        .map_err(|why| Refusal::InvalidInput(format!("The image could not be decoded: {why}")))?;
    let turned = header.orientation >= 5;
    let size = if turned {
        (header.height, header.width)
    } else {
        (header.width, header.height)
    };
    Ok((made, size))
}

/// The EXIF thumbnail and its size when it can stand in for the image at the size asked for.
async fn embedded<S: Source>(
    source: &S,
    head: &[u8],
    header: &Header,
    max_edge: u32,
) -> Result<Option<(Vec<u8>, (u32, u32))>, S::Error> {
    let Some((at, length)) = header.thumbnail else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    match head.get(at..at + length) {
        Some(inside) => bytes.extend_from_slice(inside),
        None => source.read(at as u64, length as u64, &mut bytes).await?,
    }
    let found = header::read(&bytes)
        .filter(|found| found.format == Format::Jpeg && !over_cap(found))
        .filter(|found| found.width.max(found.height) >= max_edge);
    let ratio = |header: &Header| f64::from(header.width) / f64::from(header.height);
    let alike = found.filter(|found| (ratio(found) - ratio(header)).abs() / ratio(header) <= 0.02);
    Ok(alike.map(|found| (bytes, (found.width, found.height))))
}

/// The whole file after what was read already.
async fn read_rest<S: Source>(source: &S, input: &mut Vec<u8>) -> Result<(), S::Error> {
    let left = source.size().saturating_sub(input.len() as u64);
    input.reserve_exact(usize::try_from(left).unwrap_or(0));
    while (input.len() as u64) < source.size() {
        let at = input.len() as u64;
        source
            .read(at, CHUNK.min(source.size() - at), input)
            .await?;
        if input.len() as u64 == at {
            return Err(Refusal::InvalidInput("The file ended early".to_owned()).into());
        }
    }
    Ok(())
}
