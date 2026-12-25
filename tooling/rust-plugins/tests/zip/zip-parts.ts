import type { PathSegment } from "@fdash-app/plugin-sdk/server";
import { PartsError, partsModule } from "../parts-module.ts";
import {
  type Path,
  type ReadAt,
  type UnicodePath,
  type Zip64Candidates,
  ZipFormatError,
} from "./zip-types.ts";

/** The functions of `archive-zip-testing` (`plugins/archive-zip/testing`), the zip format in Rust, with its own types. */

export interface Data {
  readonly method: number;
  readonly encrypted: boolean;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
}

interface ZipRecord {
  readonly rawName: Uint8Array;
  readonly segments: readonly PathSegment[];
  readonly isUnsafe: boolean;
  readonly isDirectory: boolean;
  readonly isSymlink: boolean;
  readonly flags: number;
  readonly mtimeMs: number;
  readonly data: Data;
}

export interface Node {
  readonly name: PathSegment;
  readonly isDirectory: boolean;
  readonly mtimeMs?: number;
}

interface Functions {
  treeNew(records: readonly ZipRecord[]): number;
  openEntry(reader: number, data: Data, offset?: number, length?: number, chunk?: number): number;
  treeSkipped(tree: number): number;
  treeNode(tree: number, path: Path): Node | undefined;
  treeChildren(tree: number, path: Path): Node[] | undefined;
  writerNew(forceZip64: boolean): number;
  writerWritten(writer: number): number;
  writerDirectory(writer: number, path: Path, mtimeMs: number): Uint8Array;
  writerBegin(writer: number, path: Path, mtimeMs: number, size: number, store: boolean): Uint8Array;
  writerData(writer: number, data: Uint8Array): Uint8Array;
  writerEnd(writer: number): Uint8Array;
  writerFinish(writer: number): Uint8Array;
  inflateNew(): number;
  inflatePut(inflate: number, data: Uint8Array): void;
  inflateStep(inflate: number): Uint8Array | undefined;
  inflateEnd(inflate: number): void;
  deflateNew(): number;
  deflatePush(deflate: number, data: Uint8Array): Uint8Array;
  deflateEnd(deflate: number): Uint8Array;
  crc32New(): number;
  crc32Update(crc: number, data: Uint8Array): void;
  crc32Digest(crc: number): number;
  decodeCp437(data: Uint8Array): string;
  toSegment(data: Uint8Array): PathSegment;
  fromSegment(name: PathSegment): Uint8Array | undefined;
  decodeEntryName(
    raw: Uint8Array,
    flags: number,
    unicode?: UnicodePath,
  ): { segments: PathSegment[]; isDirectory: boolean; isUnsafe: boolean };
  encodeEntryName(path: Path, isDirectory: boolean): Uint8Array;
  isPrecompressed(name: PathSegment): boolean;
  findExtraField(extra: Uint8Array, id: number): Uint8Array | undefined;
  applyZip64(extra: Uint8Array, values: Zip64Candidates): Zip64Candidates;
  timestampMtimeMs(extra: Uint8Array): number | undefined;
  unicodePathField(extra: Uint8Array): UnicodePath | undefined;
}
/** Those that read the archive. */
interface Reading {
  readIndex(reader: number, size: number, chunk?: number): ZipRecord[];
  next(entry: number): Uint8Array | undefined;
}

type Failure =
  | { readonly tag: "format"; readonly val: string }
  | { readonly tag: "source" }
  | { readonly tag: "other"; readonly val: string };

/** What the archives of the tests are read with, by number, and how their last read failed. */
const readers: { read: ReadAt; failure?: unknown }[] = [];
const numbers = new Map<ReadAt, number>();

export function readerOf(read: ReadAt): number {
  const known = numbers.get(read);
  if (known !== undefined) return known;
  numbers.set(read, readers.length);
  return readers.push({ read }) - 1;
}

const parts = await partsModule("archive-zip-testing", {
  async read(at: number, offset: number, length: number) {
    const reader = readers[at];
    if (reader === undefined) throw new Error("unknown reader");
    try {
      return await reader.read(offset, length);
    } catch (error) {
      reader.failure = error;
      throw error;
    }
  },
});

/** The error the test expects: the format's own, or the one its read threw. */
function thrown(error: unknown, reader?: number): unknown {
  if (!(error instanceof PartsError)) return error;
  const failure = error.failure as Failure;
  if (failure.tag === "format") return new ZipFormatError(failure.val);
  if (failure.tag === "other") return new Error(failure.val);
  return reader === undefined ? error : readers[reader]?.failure;
}

export function zip<Name extends keyof Functions>(
  name: Name,
  ...args: Parameters<Functions[Name]>
): ReturnType<Functions[Name]> {
  try {
    return parts.call(name, ...args) as ReturnType<Functions[Name]>;
  } catch (error) {
    throw thrown(error);
  }
}

/** Calls a function that reads the archive of `reader`. */
export async function reading<Name extends keyof Reading>(
  reader: number,
  name: Name,
  ...args: Parameters<Reading[Name]>
): Promise<ReturnType<Reading[Name]>> {
  try {
    return (await parts.wait(name, ...args)) as ReturnType<Reading[Name]>;
  } catch (error) {
    throw thrown(error, reader);
  }
}
