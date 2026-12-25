import type { PathSegment } from "@fdash-app/plugin-sdk/server";

/** The zip format in Rust as its tests see it. */

/** An archive the format refuses; the message is fit to show to the user. */
export class ZipFormatError extends Error {
  override readonly name = "ZipFormatError";
}

/** Reads `length` bytes at `offset` of the archive. May return fewer bytes only at the end. */
export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

export type Path = readonly PathSegment[];

/** One central directory record, decoded. */
export interface ZipEntry {
  /** Position in the central directory (archive order). */
  readonly index: number;
  readonly rawName: Uint8Array;
  readonly segments: readonly PathSegment[];
  readonly unsafe: boolean;
  readonly isDirectory: boolean;
  readonly isSymlink: boolean;
  readonly method: number;
  readonly flags: number;
  readonly encrypted: boolean;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
  readonly mtimeMs: number;
}

export interface ZipIndex {
  readonly entries: readonly ZipEntry[];
  /** The archive size the index was read with. */
  readonly size: number;
}

export interface EntryRange {
  readonly offset?: number;
  readonly length?: number;
}

export interface DecodedName {
  readonly segments: readonly PathSegment[];
  readonly isDirectory: boolean;
  readonly unsafe: boolean;
}

export interface UnicodePath {
  readonly nameCrc32: number;
  readonly name: Uint8Array;
}

export interface Zip64Candidates {
  readonly uncompressedSize: number;
  readonly compressedSize: number;
  readonly localHeaderOffset: number;
}

export interface ZipWriterOptions {
  /** Write ZIP64 records everywhere, while sizes are small. */
  readonly forceZip64?: boolean;
}

export interface AddFileOptions {
  /** Store instead of deflating. */
  readonly store?: boolean;
}
