import type { pluginRuntime } from "@fdash-app/contracts";
import type { TaskFiles } from "./call-context.ts";
import { pluginError } from "./plugin-error.ts";
import { utf8Bytes } from "./utf8.ts";

type EditPiece = pluginRuntime.EditPiece;
type ExpectedFile = pluginRuntime.ExpectedFile;
type FilePart = pluginRuntime.FilePart;

/** What a parser of a file format needs: the size, and any bytes. */
export interface FileReader {
  readonly size: number;
  /** The bytes from `offset`, exactly `length` of them; an error when the file ends before. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** Reads the file at `path`, whose size `files.stat` told. */
export function fileReader(
  files: Pick<TaskFiles, "read">,
  path: pluginRuntime.VfsPath,
  size: number,
): FileReader {
  return {
    size,
    async read(offset, length) {
      const bytes = new Uint8Array(length);
      let filled = 0;
      if (length > 0)
        for await (const chunk of files.read(path, { offset, length })) {
          if (filled + chunk.length > length) throw tooShort();
          bytes.set(chunk, filled);
          filled += chunk.length;
        }
      if (filled < length) throw tooShort();
      return bytes;
    },
  };
}

/**
 * The file as `pieces` make it, before anything is written. Read the result with the parser that read the
 * old file, and return the plan only when it finds what it should. `others`: the files of the `file`
 * pieces, in their order.
 */
export function editedFile(
  old: FileReader,
  pieces: readonly EditPiece[],
  others: readonly FileReader[] = [],
): FileReader {
  let size = 0;
  let nextOther = 0;
  const places = pieces.map((piece) => {
    const reader = piece.tag === "file" ? others[nextOther++] : undefined;
    const place = readerOf(piece, old, reader);
    const start = size;
    size += place.length;
    return { ...place, start };
  });
  return {
    size,
    async read(offset, length) {
      if (offset + length > size) throw tooShort();
      const bytes = new Uint8Array(length);
      for (const { start, length: whole, read } of places) {
        const from = Math.max(offset, start);
        const to = Math.min(offset + length, start + whole);
        if (from < to) bytes.set(await read(from - start, to - from), from - offset);
      }
      return bytes;
    },
  };
}

interface Place {
  readonly length: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

function readerOf(piece: EditPiece, old: FileReader, other: FileReader | undefined): Place {
  switch (piece.tag) {
    case "old": {
      const { offset, length } = piece.val;
      return { length, read: (from, count) => old.read(offset + from, count) };
    }
    case "new": {
      const content = piece.val.tag === "text" ? utf8Bytes(piece.val.val) : bytesOf(piece.val.val);
      return { length: content.length, read: async (from, count) => content.slice(from, from + count) };
    }
    case "zeros":
      return { length: piece.val.length, read: async (_from, count) => new Uint8Array(count) };
    case "file": {
      const { offset, length } = piece.val.part;
      if (other === undefined) throw pluginError("invalidInput", "A `file` piece has no reader");
      return { length, read: (from, count) => other.read(offset + from, count) };
    }
  }
}

/** A piece of new bytes. */
export function newPiece(bytes: Uint8Array): EditPiece {
  return { tag: "new", val: { tag: "base64", val: base64Of(bytes) } };
}

/** A part of a file with the digest of its bytes. */
export async function filePart(file: FileReader, offset: number, length: number): Promise<FilePart> {
  return { offset, length, sha256: await sha256Of(await file.read(offset, length)) };
}

/** The file as the plugin saw it. `ranges`: what it has read; every byte the edit drops must lie in one. */
export async function expectedFile(
  file: FileReader,
  mtimeMs: number,
  ranges: readonly { readonly offset: number; readonly length: number }[],
): Promise<ExpectedFile> {
  const parts: FilePart[] = [];
  for (const { offset, length } of ranges) parts.push(await filePart(file, offset, length));
  return { size: file.size, mtimeMs, parts };
}

const tooShort = () => pluginError("invalidInput", "The file ends before the bytes that were asked for");

/** The part of Web Crypto used here; every host has it, but plain ES2024 has no types of it. */
interface WebCrypto {
  readonly subtle: { digest(algorithm: "SHA-256", bytes: Uint8Array): Promise<ArrayBuffer> };
}

async function sha256Of(bytes: Uint8Array): Promise<string> {
  const { crypto } = globalThis as unknown as { readonly crypto: WebCrypto };
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64Of(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += 3) {
    const [first = 0, second = 0, third = 0] = bytes.subarray(at, at + 3);
    const group = (first << 16) | (second << 8) | third;
    const letters = [18, 12, 6, 0].map((shift) => ALPHABET.charAt((group >> shift) & 63)).join("");
    const used = Math.min(bytes.length - at, 3) + 1;
    parts.push(letters.slice(0, used).padEnd(4, "="));
  }
  return parts.join("");
}

function bytesOf(base64: string): Uint8Array {
  const letters = base64.replace(/=+$/, "");
  const bytes = new Uint8Array(Math.floor((letters.length * 6) / 8));
  let [bits, held, filled] = [0, 0, 0];
  for (const letter of letters) {
    bits = ((bits << 6) | ALPHABET.indexOf(letter)) & 0xffff;
    held += 6;
    if (held < 8) continue;
    held -= 8;
    bytes[filled] = (bits >> held) & 0xff;
    filled += 1;
  }
  return bytes;
}
