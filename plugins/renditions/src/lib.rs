//! WebP thumbnails of JPEG, PNG and WebP images with a ThumbHash: `plugins/renditions` in Rust.
#![cfg_attr(
    feature = "testing",
    allow(dead_code, reason = "the tests bring their own codec")
)]

mod header;
mod image;
mod libc;
#[cfg(not(feature = "testing"))]
mod plugin;
mod render;
mod resize;
#[cfg(feature = "testing")]
mod testing;
mod webp;

// Only the plugin itself needs it.
#[cfg(feature = "testing")]
use fdash_plugin_sdk as _;
