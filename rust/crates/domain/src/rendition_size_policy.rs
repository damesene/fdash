//! The sizes in which renditions are made, which one a shown size takes, and the limits of making one.

/// The sizes renditions are made in (ADR-0034, `RenditionSizePolicy`): the longer edge in pixels.
/// Phase 1 accepts only these buckets, the freedesktop thumbnail sizes plus a screen size; the wire
/// format, the cache key and the plugin call carry any size, so allowing more later changes only
/// this policy.
pub const RENDITION_BUCKETS: [u32; 5] = [128, 256, 512, 1024, LARGEST_BUCKET];
const LARGEST_BUCKET: u32 = 2048;

text_enum! {
    /// Raster formats a rendition may come in (never SVG: a rendition must be safe to show as an
    /// image).
    RenditionFormat {
        Webp = "webp",
        Jpeg = "jpeg",
        Png = "png",
    }
}

/// An image's size in pixels (a rendition's, or the source image's own).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PixelSize {
    pub width: u32,
    pub height: u32,
}

/// Limits of making one rendition: input size and the time one plugin call may take.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RenditionLimits {
    /// Files above this are not given to the plugin (a cached failure).
    pub max_input_bytes: u64,
    /// One plugin call; a call that takes longer is cancelled and its process restarted.
    pub call_timeout_ms: u64,
}

/// 64 MiB input, 15 s per call (12 MP to 2048 px takes about 1 to 3 s; slower CPUs get room).
impl Default for RenditionLimits {
    fn default() -> Self {
        Self {
            max_input_bytes: 64 * 1024 * 1024,
            call_timeout_ms: 15_000,
        }
    }
}

/// Whether `edge` is a size the policy makes renditions in.
pub fn is_rendition_bucket(edge: u32) -> bool {
    RENDITION_BUCKETS.contains(&edge)
}

/// The bucket for an image shown `edge` device pixels long (its display size times the device pixel
/// ratio): the smallest bucket at least that large, else the largest. The core picks it, so clients
/// need no copy of the table.
pub fn rendition_bucket_for(edge: f64) -> u32 {
    RENDITION_BUCKETS
        .into_iter()
        .find(|bucket| f64::from(*bucket) >= edge)
        .unwrap_or(LARGEST_BUCKET)
}
