import { readFile } from "node:fs/promises";
import type { PathSegment } from "@fdash-app/plugin-sdk/server";
import { generateBindings } from "../../../apps/plugin-host/src/wasm/bindgen.ts";
import { type CoreModule, webAssembly } from "../../../apps/plugin-host/src/wasm/webassembly.ts";
import type { ReadAt } from "../../../plugins/archive-zip/src/zip/bytes.ts";
import { ZipFormatError } from "../../../plugins/archive-zip/src/zip/errors.ts";
import type { UnicodePath } from "../../../plugins/archive-zip/src/zip/names.ts";
import { componentFile } from "../plugins.mjs";

/** The zip format in Rust (`plugins/archive-zip/format`) as the component `archive-zip-testing`, with its own types. */
const COMPONENT = componentFile("archive-zip-testing");
const HOST = "fdash:zip-testing/host";
const ZIP = "fdash:zip-testing/zip";

export interface Data {
  method: number;
  encrypted: boolean;
  crc32: number;
  compressedSize: bigint;
  uncompressedSize: bigint;
  localHeaderOffset: bigint;
}

interface ZipRecord {
  rawName: Uint8Array;
  segments: PathSegment[];
  isUnsafe: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
  flags: number;
  mtimeMs: bigint;
  data: Data;
}

export interface Node {
  name: PathSegment;
  isDirectory: boolean;
  mtimeMs: bigint | undefined;
}

interface Candidates {
  uncompressedSize: bigint;
  compressedSize: bigint;
  localHeaderOffset: bigint;
}

export type Path = readonly PathSegment[];

interface Zip {
  readIndex(reader: number, size: bigint, chunk?: bigint): Promise<ZipRecord[]>;
  openEntry(reader: number, data: Data, offset?: bigint, length?: bigint, chunk?: bigint): number;
  next(entry: number): Promise<Uint8Array | undefined>;
  treeNew(records: ZipRecord[]): number;
  treeSkipped(tree: number): bigint;
  treeNode(tree: number, path: Path): Node | undefined;
  treeChildren(tree: number, path: Path): Node[] | undefined;
  writerNew(forceZip64: boolean): number;
  writerWritten(writer: number): bigint;
  writerDirectory(writer: number, path: Path, mtimeMs: bigint): Uint8Array;
  writerBegin(writer: number, path: Path, mtimeMs: bigint, size: bigint, store: boolean): Uint8Array;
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
  applyZip64(extra: Uint8Array, values: Candidates): Candidates;
  timestampMtimeMs(extra: Uint8Array): bigint | undefined;
  unicodePathField(extra: Uint8Array): UnicodePath | undefined;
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

const host = {
  async read(at: number, offset: bigint, length: bigint): Promise<Uint8Array> {
    const reader = readers[at];
    try {
      if (reader === undefined) throw new Error("unknown reader");
      return await reader.read(Number(offset), Number(length));
    } catch (error) {
      if (reader !== undefined) reader.failure = error;
      throw Object.assign(new Error("the read failed"), { payload: "" });
    }
  },
};

export const zip = await instantiate();

async function instantiate(): Promise<Zip> {
  const bindings = await generateBindings(await readFile(COMPONENT), {
    imports: [`${HOST}#read`],
    exports: [`${ZIP}#read-index`, `${ZIP}#next`],
  });
  const modules = new Map<string, CoreModule>();
  for (const [name, bytes] of bindings.coreModules) modules.set(name, await webAssembly.compile(bytes));
  const glue = (await import(
    `data:text/javascript;base64,${Buffer.from(bindings.glue).toString("base64")}`
  )) as {
    instantiate(core: (name: string) => CoreModule | undefined, imports: object): Record<string, unknown>;
  };
  return glue.instantiate((name) => modules.get(name), { [HOST]: host })[ZIP] as Zip;
}

/** The error the JavaScript module would throw. */
function thrown(error: unknown, reader?: number): unknown {
  if (typeof error !== "object" || error === null || !("payload" in error)) return error;
  const failure = error.payload as Failure | string;
  if (typeof failure === "string") return new Error(failure);
  if (failure.tag === "format") return new ZipFormatError(failure.val);
  if (failure.tag === "other") return new Error(failure.val);
  return reader === undefined ? error : readers[reader]?.failure;
}

export function sync<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw thrown(error);
  }
}

/** One call that waits at a time: the instance does not take a second one meanwhile. */
let last: Promise<unknown> = Promise.resolve();
export function waiting<T>(reader: number, run: () => Promise<T>): Promise<T> {
  const done = last.then(run).catch((error: unknown) => {
    throw thrown(error, reader);
  });
  last = done.catch(() => undefined);
  return done;
}
