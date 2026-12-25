//! Resizing: a whole picture, or one that arrives row by row and is never whole in memory.

use fast_image_resize::images::{Image, ImageRef};
use fast_image_resize::{MulDiv, PixelType, ResizeOptions, Resizer};

use crate::render::{Fallible, Pixels};

/// The size that fits `edge` on the longer edge, never larger than the image.
pub fn fit(width: u32, height: u32, edge: u32) -> (u32, u32) {
    let longer = width.max(height);
    if longer <= edge {
        return (width, height);
    }
    let scaled =
        |side: u32| (u64::from(side) * u64::from(edge) + u64::from(longer) / 2) / u64::from(longer);
    let scaled = |side| u32::try_from(scaled(side)).unwrap_or(edge).max(1);
    (scaled(width), scaled(height))
}

/// Without alpha the resizer needs no copy of the pixels multiplied by it.
pub fn resized(pixels: Pixels, (width, height): (u32, u32), opaque: bool) -> Fallible<Pixels> {
    if (width, height) == (pixels.width, pixels.height) {
        return Ok(pixels);
    }
    let from = ImageRef::new(pixels.width, pixels.height, &pixels.rgba, PixelType::U8x4)?;
    let mut to = Image::new(width, height, PixelType::U8x4);
    let options = ResizeOptions::new().use_alpha(!opaque);
    Resizer::new().resize(&from, &mut to, &options)?;
    Ok(Pixels {
        width,
        height,
        rgba: to.into_vec(),
    })
}

/// Rows made narrower at a time.
const BAND: usize = 64;

/// A picture that arrives in rows: makes them narrow at once and the whole lower at the end, the resizer's own two
/// steps. Only the narrow rows are kept.
pub struct Rows {
    width: u32,
    target: (u32, u32),
    opaque: bool,
    band: Vec<u8>,
    narrow: Vec<u8>,
}

impl Rows {
    pub fn new(width: u32, height: u32, target: (u32, u32), opaque: bool) -> Self {
        let bytes = |width: u32, height: usize| width as usize * height * 4;
        Self {
            width,
            target,
            opaque,
            band: Vec::with_capacity(bytes(width, BAND.min(height as usize))),
            narrow: Vec::with_capacity(bytes(target.0, height as usize)),
        }
    }

    /// The next row; `channels`: grey, grey and alpha, RGB, or RGBA.
    pub fn push(&mut self, row: &[u8], channels: usize) -> Fallible<()> {
        for pixel in row.chunks_exact(channels) {
            self.band.extend_from_slice(&match *pixel {
                [grey] => [grey, grey, grey, 255],
                [grey, alpha] => [grey, grey, grey, alpha],
                [red, green, blue] => [red, green, blue, 255],
                [red, green, blue, alpha] => [red, green, blue, alpha],
                _ => return Err("unknown pixels".into()),
            });
        }
        if self.band.len() >= self.width as usize * BAND * 4 {
            self.make_narrow()?;
        }
        Ok(())
    }

    fn make_narrow(&mut self) -> Fallible<()> {
        let rows = u32::try_from(self.band.len() / (self.width as usize * 4))?;
        if rows == 0 {
            return Ok(());
        }
        let mut from = Image::from_slice_u8(self.width, rows, &mut self.band, PixelType::U8x4)?;
        if !self.opaque {
            MulDiv::new().multiply_alpha_inplace(&mut from)?;
        }
        let mut to = Image::new(self.target.0, rows, PixelType::U8x4);
        let options = ResizeOptions::new().use_alpha(false);
        Resizer::new().resize(&from, &mut to, &options)?;
        self.narrow.extend_from_slice(to.buffer());
        self.band.clear();
        Ok(())
    }

    pub fn finish(mut self) -> Fallible<Pixels> {
        self.make_narrow()?;
        let height = u32::try_from(self.narrow.len() / (self.target.0 as usize * 4))?;
        let narrow = Pixels {
            width: self.target.0,
            height,
            rgba: self.narrow,
        };
        // Already multiplied by alpha, so the resizer must not do it again.
        let mut made = resized(narrow, self.target, true)?;
        if !self.opaque {
            let (width, height) = self.target;
            let mut image = Image::from_slice_u8(width, height, &mut made.rgba, PixelType::U8x4)?;
            MulDiv::new().divide_alpha_inplace(&mut image)?;
        }
        Ok(made)
    }
}
