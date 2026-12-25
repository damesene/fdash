import type { PathSegment } from "@fdash-app/plugin-sdk/server";

/** One central directory record, decoded. Sizes and offsets are exact JavaScript numbers. */
export interface ZipEntry {
  /** Position in the central directory (archive order). */
  readonly index: number;
  readonly rawName: Uint8Array;
  readonly segments: readonly PathSegment[];
  /** Absolute, drive-relative, empty, too long, too deep, or containing `..` or NUL: skip it with a warning. */
  readonly unsafe: boolean;
  readonly isDirectory: boolean;
  /** A Unix symbolic link (its data is the link target). */
  readonly isSymlink: boolean;
  /** 0 stored, 8 deflate; anything else cannot be read. */
  readonly method: number;
  readonly flags: number;
  readonly encrypted: boolean;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
  readonly mtimeMs: number;
}

/** The decoded central directory of an archive. */
export interface ZipIndex {
  readonly entries: readonly ZipEntry[];
  /** The archive size the index was read with. */
  readonly size: number;
}
