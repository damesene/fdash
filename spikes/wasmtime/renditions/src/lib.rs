//! WebP thumbnails of JPEG, PNG and WebP images with a ThumbHash: `plugins/renditions` in Rust.
#![cfg_attr(
    feature = "testing",
    allow(dead_code, reason = "the tests bring their own codec")
)]

mod header;
mod image;
#[cfg(feature = "libwebp")]
mod libc;
#[cfg(not(feature = "testing"))]
mod plugin;
mod render;
mod resize;
#[cfg(feature = "testing")]
mod testing;
#[cfg(feature = "libwebp")]
mod webp;
