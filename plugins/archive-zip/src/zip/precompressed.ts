import type { PathSegment } from "@fdash-app/plugin-sdk/server";

/**
 * Extensions of formats that are already compressed: images, audio, video, archives and packaged
 * documents. Deflating them again costs CPU time and saves next to nothing, so `pack` stores them
 * (zip method 0). Lower case, without the dot.
 */
const PRECOMPRESSED = new Set([
  // Images
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "avif",
  "heic",
  "heif",
  "jxl",
  // Audio
  "mp3",
  "aac",
  "m4a",
  "ogg",
  "oga",
  "opus",
  "flac",
  "wma",
  // Video
  "mp4",
  "m4v",
  "mkv",
  "webm",
  "mov",
  "avi",
  "wmv",
  "mpg",
  "mpeg",
  "ts",
  "m2ts",
  "3gp",
  // Archives and compressed streams
  "zip",
  "7z",
  "rar",
  "gz",
  "tgz",
  "bz2",
  "xz",
  "zst",
  "lz4",
  "br",
  "cab",
  "jar",
  "apk",
  // Packaged documents and disk images
  "docx",
  "xlsx",
  "pptx",
  "odt",
  "ods",
  "odp",
  "epub",
  "pdf",
  "dmg",
  "iso",
  "woff",
  "woff2",
]);

/**
 * Whether an entry with this file name is stored instead of deflated: its extension (any case)
 * names an already compressed format. A name that is not UTF-8 is deflated.
 */
export function isPrecompressed(name: PathSegment): boolean {
  if (name.tag !== "text") return false;
  const dot = name.val.lastIndexOf(".");
  if (dot <= 0) return false;
  return PRECOMPRESSED.has(name.val.slice(dot + 1).toLowerCase());
}
