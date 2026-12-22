/**
 * A zip archive (or an entry in it) is malformed, truncated, or uses a feature this reader does
 * not support. The message is plain English, fit to show to the user.
 */
export class ZipFormatError extends Error {
  override readonly name = "ZipFormatError";
}
