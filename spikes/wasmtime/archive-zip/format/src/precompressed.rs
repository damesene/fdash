//! Formats that are compressed already.

use crate::segment::Segment;

/// Images, audio, video, archives and packaged documents: deflating them again costs time and saves next to nothing.
/// Lower case, sorted.
#[rustfmt::skip]
const PRECOMPRESSED: [&str; 54] = [
    "3gp", "7z", "aac", "apk", "avi", "avif", "br", "bz2", "cab", "dmg", "docx", "epub",
    "flac", "gif", "gz", "heic", "heif", "iso", "jar", "jpeg", "jpg", "jxl", "lz4", "m2ts",
    "m4a", "m4v", "mkv", "mov", "mp3", "mp4", "mpeg", "mpg", "odp", "ods", "odt", "oga",
    "ogg", "opus", "pdf", "png", "pptx", "rar", "tgz", "ts", "webm", "webp", "wma", "wmv",
    "woff", "woff2", "xlsx", "xz", "zip", "zst",
];

/// Whether a file of this name is stored instead of deflated, by its extension in any case. A name that is not
/// UTF-8 is deflated.
pub fn is_precompressed(name: &Segment) -> bool {
    let Segment::Text(name) = name else {
        return false;
    };
    match name.rsplit_once('.') {
        None | Some(("", _)) => false,
        Some((_, extension)) => PRECOMPRESSED
            .binary_search(&extension.to_lowercase().as_str())
            .is_ok(),
    }
}
