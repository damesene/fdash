//! WebP with Google's libwebp: decodes at the size that is needed, encodes as libvips does today.

use std::{ptr, slice};

use libwebp_sys::{
    VP8StatusCode, WEBP_CSP_MODE, WEBP_DEMUX_ABI_VERSION, WebPData, WebPDecode, WebPDecoderConfig,
    WebPDemuxDelete, WebPDemuxGetFrame, WebPDemuxGetI, WebPDemuxInternal, WebPDemuxReleaseIterator,
    WebPEncodeRGBA, WebPFormatFeature, WebPFree, WebPIterator,
};

use crate::render::{Fallible, Pixels, QUALITY, checked};
use crate::resize::{fit, resized};

/// The first picture, no larger than the resizer needs. An animation's first frame can cover a part of the canvas.
pub fn decode(input: Vec<u8>, size: (u32, u32), edge: u32) -> Fallible<Pixels> {
    let data = WebPData {
        bytes: input.as_ptr(),
        size: input.len(),
    };
    // SAFETY: `input` outlives the demuxer, which is deleted after its last use.
    unsafe {
        let demux = WebPDemuxInternal(&data, 0, ptr::null_mut(), WEBP_DEMUX_ABI_VERSION as _);
        if demux.is_null() {
            return Err("no WebP".into());
        }
        let width = WebPDemuxGetI(demux, WebPFormatFeature::WEBP_FF_CANVAS_WIDTH);
        let height = WebPDemuxGetI(demux, WebPFormatFeature::WEBP_FF_CANVAS_HEIGHT);
        if let Err(error) = checked(size, (width, height)) {
            WebPDemuxDelete(demux);
            return Err(error);
        }
        let mut frame: WebPIterator = std::mem::zeroed();
        let decoded = if WebPDemuxGetFrame(demux, 1, &mut frame) == 0 {
            Err("no picture".into())
        } else {
            decode_frame(&frame, width, height, edge)
        };
        WebPDemuxReleaseIterator(&mut frame);
        WebPDemuxDelete(demux);
        drop(input);
        let (pixels, opaque) = decoded?;
        resized(pixels, fit(width, height, edge), opaque)
    }
}

/// # Safety
/// `frame` must come from a demuxer that still lives.
unsafe fn decode_frame(
    frame: &WebPIterator,
    width: u32,
    height: u32,
    edge: u32,
) -> Fallible<(Pixels, bool)> {
    let side = |side: i32| u32::try_from(side);
    let (frame_width, frame_height) = (side(frame.width)?, side(frame.height)?);
    let whole = (frame_width, frame_height) == (width, height);
    let (width, height) = if whole {
        fit(width, height, edge.saturating_mul(2))
    } else {
        (width, height)
    };
    let stride = usize::try_from(width)? * 4;
    let mut rgba = vec![0; stride * usize::try_from(height)?];
    let start = if whole {
        0
    } else {
        usize::try_from(frame.y_offset)? * stride + usize::try_from(frame.x_offset)? * 4
    };
    let place = rgba.get_mut(start..).ok_or("a frame outside its canvas")?;

    let mut config = WebPDecoderConfig::new().map_err(|()| "another libwebp")?;
    if whole && width != frame_width {
        config.options.use_scaling = 1;
        config.options.scaled_width = i32::try_from(width)?;
        config.options.scaled_height = i32::try_from(height)?;
    }
    config.output.colorspace = WEBP_CSP_MODE::MODE_RGBA;
    config.output.is_external_memory = 1;
    config.output.u.RGBA.rgba = place.as_mut_ptr();
    config.output.u.RGBA.stride = i32::try_from(stride)?;
    config.output.u.RGBA.size = place.len();
    // SAFETY: libwebp checks the stride and the size against the picture before it writes.
    match unsafe { WebPDecode(frame.fragment.bytes, frame.fragment.size, &mut config) } {
        VP8StatusCode::VP8_STATUS_OK => {
            let pixels = Pixels {
                width,
                height,
                rgba,
            };
            Ok((pixels, whole && frame.has_alpha == 0))
        }
        status => Err(format!("libwebp: {status:?}").into()),
    }
}

/// Method 4 and the other defaults of libwebp; without alpha when every pixel is opaque.
pub fn encode(pixels: &Pixels) -> Fallible<Vec<u8>> {
    let (width, height) = (i32::try_from(pixels.width)?, i32::try_from(pixels.height)?);
    assert_eq!(
        pixels.rgba.len(),
        pixels.width as usize * pixels.height as usize * 4
    );
    let mut made = ptr::null_mut();
    // SAFETY: the pixels are as many as the size says; what libwebp made is copied, then freed.
    unsafe {
        let rgba = pixels.rgba.as_ptr();
        let size = WebPEncodeRGBA(
            rgba,
            width,
            height,
            width * 4,
            f32::from(QUALITY),
            &mut made,
        );
        if size == 0 {
            return Err("libwebp could not encode".into());
        }
        let encoded = slice::from_raw_parts(made, size).to_vec();
        WebPFree(made.cast());
        Ok(encoded)
    }
}
