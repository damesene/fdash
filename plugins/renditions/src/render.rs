//! Decodes, resizes, turns upright and encodes one image: JPEG, PNG or WebP to WebP.

use std::error::Error;
use std::io::Cursor;

use png::{ColorType, InterlaceInfo};
use zune_core::bytestream::ZCursor;
use zune_core::colorspace::ColorSpace;
use zune_core::options::DecoderOptions;
use zune_jpeg::{JpegDecoder, JpegScale, ScanlineReadStatus};

use crate::header::Format;
use crate::image::{Decode, MAX_EDGE};
use crate::resize::{Rows, fit, resized};
use crate::webp;

/// WebP quality of every rendition.
pub const QUALITY: u8 = 80;
/// Longest edge of the image a ThumbHash is computed from (the format's limit).
const HASH_EDGE: u32 = 100;

pub type Fallible<T> = Result<T, Box<dyn Error>>;

pub struct Pixels {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

pub struct Rendered {
    pub width: u32,
    pub height: u32,
    pub webp: Vec<u8>,
    pub hash: Vec<u8>,
}

pub fn render(decode: Decode) -> Fallible<Rendered> {
    let (input, size, edge) = (decode.input, decode.size, decode.max_edge);
    let decoded = match decode.format {
        Format::Jpeg => jpeg(input, size, edge)?,
        Format::Png => png(input, size, edge)?,
        Format::Webp => webp::decode(input, size, edge)?,
    };
    let small = upright(decoded, decode.orientation);
    let encoded = webp::encode(&small)?;
    let (width, height) = (small.width, small.height);
    let hash_size = fit(width, height, HASH_EDGE);
    let tiny = resized(small, hash_size, false)?;
    let hash = thumbhash::rgba_to_thumb_hash(
        usize::try_from(tiny.width)?,
        usize::try_from(tiny.height)?,
        &tiny.rgba,
    );
    Ok(Rendered {
        width,
        height,
        webp: encoded,
        hash,
    })
}

/// The checked size, unless the decoder found another one: its picture could need more memory than there is, and
/// running out of it ends the process instead of being an error.
pub fn checked((width, height): (u32, u32), found: (u32, u32)) -> Fallible<(u32, u32)> {
    if found == (width, height) {
        Ok(found)
    } else {
        Err("its decoder reads another size than its header has".into())
    }
}

fn jpeg_decoder(input: &[u8]) -> Fallible<JpegDecoder<ZCursor<&[u8]>>> {
    let options = DecoderOptions::default()
        .jpeg_set_out_colorspace(ColorSpace::RGBA)
        .set_max_width(MAX_EDGE as usize)
        .set_max_height(MAX_EDGE as usize);
    let mut decoder = JpegDecoder::new_with_options(ZCursor::new(input), options);
    decoder.decode_headers()?;
    if decoder.input_colorspace() == Some(ColorSpace::CMYK) && !has_adobe_marker(input) {
        return Err("CMYK without Adobe's marker, whose inks would be read inverted".into());
    }
    Ok(decoder)
}

/// With it a file's inks are inverted, which the decoder takes for granted.
fn has_adobe_marker(input: &[u8]) -> bool {
    let is_marker = |at: &[u8]| at.starts_with(b"\xff\xee") && at.ends_with(b"Adobe");
    input.windows(9).any(is_marker)
}

/// Decoded at the smallest of the sizes n/8 that leaves the resizer at least twice what is asked for: less shows as
/// false patterns. Above a half, rows at full size take less memory, but not of a picture whose coefficients are
/// kept whole (progressive): there they would be kept twice.
fn jpeg(input: Vec<u8>, size: (u32, u32), edge: u32) -> Fallible<Pixels> {
    const SCALES: [JpegScale; 7] = [
        JpegScale::Eighth,
        JpegScale::Quarter,
        JpegScale::ThreeEighths,
        JpegScale::Half,
        JpegScale::FiveEighths,
        JpegScale::ThreeQuarters,
        JpegScale::SevenEighths,
    ];
    let mut decoder = jpeg_decoder(&input)?;
    let (width, height) = decoder.dimensions().ok_or("no size")?;
    let found = (u32::try_from(width)?, u32::try_from(height)?);
    let (whole_width, whole_height) = checked(size, found)?;
    let target = fit(whole_width, whole_height, edge);
    let longer = 2 * usize::try_from(edge)?;
    let scaled = SCALES.into_iter().find_map(|scale| {
        let size = decoder.scaled_dimensions(scale)?;
        (size.0.max(size.1) >= longer).then_some((scale, size))
    });
    let in_rows = decoder.buffers_all_coefficients() == Some(false)
        && scaled.is_none_or(|(_, size)| size.0 > width.div_ceil(2));
    if in_rows && let Some(pixels) = jpeg_rows(jpeg_decoder(&input)?, target)? {
        return Ok(pixels);
    }
    let ((width, height), rgba) = if let Some((scale, size)) = scaled {
        let mut rgba = vec![0; decoder.scaled_output_buffer_size(scale).ok_or("no size")?];
        decoder.decode_scaled_into(scale, &mut rgba)?;
        (size, rgba)
    } else {
        ((width, height), decoder.decode()?)
    };
    drop(decoder);
    drop(input);
    let pixels = Pixels {
        width: u32::try_from(width)?,
        height: u32::try_from(height)?,
        rgba,
    };
    resized(pixels, target, true)
}

/// None when the file ends early or is damaged: only `decode` gives such a picture its grey end.
fn jpeg_rows(
    mut decoder: JpegDecoder<ZCursor<&[u8]>>,
    target: (u32, u32),
) -> Fallible<Option<Pixels>> {
    let (width, height) = decoder.dimensions().ok_or("no size")?;
    let mut rows = Rows::new(u32::try_from(width)?, u32::try_from(height)?, target, true);
    let mut lines = decoder.scanline_output();
    let stride = width * 4;
    let mut some = vec![0; stride * 16];
    loop {
        match lines.read_scanlines(&mut some, stride) {
            Ok(ScanlineReadStatus::RowsProcessed { rows: count }) => {
                for row in some.chunks_exact(stride).take(count) {
                    rows.push(row, 4)?;
                }
            }
            Ok(ScanlineReadStatus::Complete) => return Ok(Some(rows.finish()?)),
            Ok(_) | Err(_) => return Ok(None),
        }
    }
}

/// Row by row, with a grey end when the file is cut. Only an interlaced picture is decoded whole; cut, it is coarse.
fn png(input: Vec<u8>, size: (u32, u32), edge: u32) -> Fallible<Pixels> {
    let mut decoder = png::Decoder::new(Cursor::new(input));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info()?;
    let info = reader.info();
    let (width, height) = checked(size, (info.width, info.height))?;
    let interlaced = info.interlaced;
    let colour = reader.output_color_type().0;
    let opaque = !matches!(colour, ColorType::Rgba | ColorType::GrayscaleAlpha);
    let channels = colour.samples();
    let mut rows = Rows::new(width, height, fit(width, height, edge), opaque);
    if interlaced {
        let mut raw = vec![0; reader.output_buffer_size().ok_or("too large")?];
        let (stride, bits) = (width as usize * channels, u8::try_from(channels * 8)?);
        let mut empty = true;
        loop {
            match reader.next_interlaced_row() {
                Ok(Some(row)) => {
                    let InterlaceInfo::Adam7(pass) = row.interlace() else {
                        return Err("a row of no pass".into());
                    };
                    png::splat_interlaced_row(&mut raw, stride, row.data(), pass, bits);
                    empty = false;
                }
                Err(error) if empty => return Err(error.into()),
                Ok(None) | Err(_) => break,
            }
        }
        drop(reader);
        for row in raw.chunks_exact(width as usize * channels) {
            rows.push(row, channels)?;
        }
    } else {
        let mut read = 0;
        while read < height {
            match reader.next_row() {
                Ok(Some(row)) => rows.push(row.data(), channels)?,
                Err(error) if read == 0 => return Err(error.into()),
                Ok(None) | Err(_) => break,
            }
            read += 1;
        }
        let grey = vec![128; width as usize * channels];
        for _ in read..height {
            rows.push(&grey, channels)?;
        }
    }
    rows.finish()
}

pub fn upright(pixels: Pixels, orientation: u16) -> Pixels {
    if !(2..=8).contains(&orientation) {
        return pixels;
    }
    let (width, height) = (pixels.width as usize, pixels.height as usize);
    let (across, down) = if orientation >= 5 {
        (height, width)
    } else {
        (width, height)
    };
    let mut rgba = Vec::with_capacity(pixels.rgba.len());
    for y in 0..down {
        for x in 0..across {
            let (from_x, from_y) = match orientation {
                2 => (width - 1 - x, y),
                3 => (width - 1 - x, height - 1 - y),
                4 => (x, height - 1 - y),
                5 => (y, x),
                6 => (y, height - 1 - x),
                7 => (width - 1 - y, height - 1 - x),
                _ => (width - 1 - y, x),
            };
            let at = (from_y * width + from_x) * 4;
            rgba.extend_from_slice(&pixels.rgba[at..at + 4]);
        }
    }
    Pixels {
        width: across as u32,
        height: down as u32,
        rgba,
    }
}
