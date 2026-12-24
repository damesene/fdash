//! Decodes, resizes, turns upright and encodes one image: JPEG, PNG or WebP to WebP.

use std::error::Error;
use std::io::Cursor;

#[cfg(not(feature = "libwebp"))]
use image_webp::WebPDecoder;
use png::ColorType;
use zune_core::bytestream::ZCursor;
use zune_core::colorspace::ColorSpace;
use zune_core::options::DecoderOptions;
use zune_jpeg::{JpegDecoder, JpegScale, ScanlineReadStatus};

use crate::header::Format;
use crate::resize::{Rows, fit, resized};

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

pub fn render(input: Vec<u8>, format: Format, edge: u32, orientation: u16) -> Fallible<Rendered> {
    let decoded = match format {
        Format::Jpeg => jpeg(input, edge)?,
        Format::Png => png(input, edge)?,
        #[cfg(feature = "libwebp")]
        Format::Webp => crate::webp::decode(input, edge)?,
        #[cfg(not(feature = "libwebp"))]
        Format::Webp => webp(input, edge)?,
    };
    let small = upright(decoded, orientation);
    let encoded = encode(&small)?;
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

#[cfg(not(feature = "libwebp"))]
fn rgb_if_opaque(pixels: &Pixels) -> Option<Vec<u8>> {
    let opaque = pixels.rgba.chunks_exact(4).all(|pixel| pixel[3] == 255);
    opaque.then(|| {
        pixels
            .rgba
            .chunks_exact(4)
            .flat_map(|pixel| [pixel[0], pixel[1], pixel[2]])
            .collect()
    })
}

#[cfg(feature = "libwebp")]
use crate::webp::encode;

#[cfg(all(feature = "zenwebp", not(feature = "libwebp")))]
fn encode(pixels: &Pixels) -> Fallible<Vec<u8>> {
    use zenwebp::{EncodeRequest, LossyConfig, PixelLayout};
    let config = LossyConfig::new()
        .with_quality(f32::from(QUALITY))
        .with_method(4);
    let rgb = rgb_if_opaque(pixels);
    let (data, layout) = match &rgb {
        Some(rgb) => (rgb, PixelLayout::Rgb8),
        None => (&pixels.rgba, PixelLayout::Rgba8),
    };
    let request = EncodeRequest::lossy(&config, data, layout, pixels.width, pixels.height);
    request.encode().map_err(|error| error.to_string().into())
}

#[cfg(not(any(feature = "zenwebp", feature = "libwebp")))]
fn encode(pixels: &Pixels) -> Fallible<Vec<u8>> {
    use image_webp::{ColorType, EncoderParams, WebPEncoder};
    let mut encoded = Vec::new();
    let mut encoder = WebPEncoder::new(&mut encoded);
    let mut params = EncoderParams::default();
    params.use_lossy = true;
    params.lossy_quality = QUALITY;
    encoder.set_params(params);
    match rgb_if_opaque(pixels) {
        Some(rgb) => encoder.encode(&rgb, pixels.width, pixels.height, ColorType::Rgb8)?,
        None => encoder.encode(&pixels.rgba, pixels.width, pixels.height, ColorType::Rgba8)?,
    }
    Ok(encoded)
}

fn jpeg_decoder(input: &[u8]) -> Fallible<JpegDecoder<ZCursor<&[u8]>>> {
    let options = DecoderOptions::default().jpeg_set_out_colorspace(ColorSpace::RGBA);
    let mut decoder = JpegDecoder::new_with_options(ZCursor::new(input), options);
    decoder.decode_headers()?;
    Ok(decoder)
}

/// Decoded at the smallest of the sizes n/8 that leaves the resizer at least twice what is asked for: less shows as
/// false patterns. Above a half, rows at full size take less memory, but not of a picture whose coefficients are
/// kept whole (progressive): there they would be kept twice.
fn jpeg(input: Vec<u8>, edge: u32) -> Fallible<Pixels> {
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
    let target = fit(u32::try_from(width)?, u32::try_from(height)?, edge);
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

/// Row by row, with a grey end when the file is cut; only an interlaced picture is decoded whole.
fn png(input: Vec<u8>, edge: u32) -> Fallible<Pixels> {
    let mut decoder = png::Decoder::new(Cursor::new(input));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info()?;
    let info = reader.info();
    let (width, height, interlaced) = (info.width, info.height, info.interlaced);
    let colour = reader.output_color_type().0;
    let opaque = !matches!(colour, ColorType::Rgba | ColorType::GrayscaleAlpha);
    let channels = colour.samples();
    let mut rows = Rows::new(width, height, fit(width, height, edge), opaque);
    if interlaced {
        let mut raw = vec![0; reader.output_buffer_size().ok_or("too large")?];
        reader.next_frame(&mut raw)?;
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

#[cfg(not(feature = "libwebp"))]
/// Of an animation the first frame, as the codecs of today.
fn webp(input: Vec<u8>, edge: u32) -> Fallible<Pixels> {
    let mut decoder = WebPDecoder::new(Cursor::new(input))?;
    let (width, height) = decoder.dimensions();
    let mut raw = vec![0; decoder.output_buffer_size().ok_or("too large")?];
    decoder.read_image(&mut raw)?;
    let channels = if decoder.has_alpha() { 4 } else { 3 };
    let target = fit(width, height, edge);
    let mut rows = Rows::new(width, height, target, channels == 3);
    for row in raw.chunks_exact(width as usize * channels) {
        rows.push(row, channels)?;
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
