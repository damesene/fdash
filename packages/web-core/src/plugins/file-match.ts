/**
 * Matching a file by name and MIME type against what plugins declare (OQ-7 file types, brief 8.6
 * viewers), and how specific a match is. Pure: the names come from the listing, the MIME type from
 * the extension (`mimeTypeOf`), since listings carry none.
 */

/** How specific a match is: higher wins (owner decision 2026-12-21: extension, MIME, file type). */
export const MATCH_RANK = { extension: 4, mimeType: 3, mimeWildcard: 2, fileType: 1 } as const;

/** The longest declared extension the name ends with, case-insensitively (`.tar.gz` before `.gz`). */
export function matchedExtension(name: string, extensions: readonly string[]): string | undefined {
  const lower = name.toLowerCase();
  let best: string | undefined;
  for (const extension of extensions) {
    // A name that is only the extension (`.gz`) is a hidden file without one.
    if (lower.length > extension.length && lower.endsWith(extension)) {
      if (best === undefined || extension.length > best.length) best = extension;
    }
  }
  return best;
}

/** The rank of a MIME type match: an exact type above a wildcard (`image/*`); 0 when none. */
export function mimeRank(mimeType: string | undefined, declared: readonly string[]): number {
  if (mimeType === undefined) return 0;
  if (declared.includes(mimeType)) return MATCH_RANK.mimeType;
  const family = `${mimeType.split("/")[0] ?? ""}/*`;
  return declared.includes(family) ? MATCH_RANK.mimeWildcard : 0;
}

/**
 * The extension choices apply to: the last part with its dot, lower case (`.txt`); "" without one
 * or when it holds more than letters and digits (it could not be stored as a setting).
 */
export function lastExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  const extension = dot <= 0 ? "" : name.slice(dot).toLowerCase();
  return /^\.[a-z0-9]{1,32}$/.test(extension) ? extension : "";
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".txt": "text/plain",
  ".text": "text/plain",
  ".log": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".xml": "application/xml",
  ".json": "application/json",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".wav": "audio/wav",
};

/** The MIME type a name suggests by its extension; `undefined` when fdash does not know it. */
export function mimeTypeOf(name: string): string | undefined {
  return MIME_TYPES[lastExtension(name)];
}
