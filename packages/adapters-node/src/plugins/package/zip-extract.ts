import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { crc32, inflateRaw } from "node:zlib";
import {
  type DomainError,
  domainError,
  err,
  type NameRules,
  nameProblem,
  ok,
  parseEntryName,
  type Result,
} from "@fdash-app/domain";

const inflate = promisify(inflateRaw);

/** What a plugin package may hold (decisions log "M5 L4: plugin package limits"). */
export interface ZipLimits {
  readonly maxEntries: number;
  /** Sum of the unpacked sizes of all files. */
  readonly maxTotalBytes: number;
}

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_FILE_HEADER = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const END_RECORD_SIZE = 22;
const MAX_COMMENT = 0xffff;
const FLAG_ENCRYPTED = 0x1;
const FLAG_UTF8 = 0x800;
const METHOD_STORED = 0;
const METHOD_DEFLATED = 8;
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const WINDOWS_NAMES: NameRules = { charset: "windows", requiresUtf8: true, maxLength: 255 };

interface ZipEntry {
  readonly segments: readonly string[];
  readonly directory: boolean;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
}

const invalid = (message: string, details?: Record<string, unknown>) =>
  err(domainError("VALIDATION_ERROR", `The package is not a valid plugin archive: ${message}`, details));

/**
 * Unpacks a plugin package (a zip, brief 8.2) into the empty folder `target`. Plugin packages are
 * small, so the archive is read whole; every entry is checked before anything is written: no
 * absolute or `..` paths, no names Windows cannot store, no links, no encryption, no Zip64, at most `limits` entries and bytes.
 * Each file's size and CRC-32 are verified while it is written; a failure leaves a partly written
 * `target` that the caller removes.
 */
export async function extractZip(
  archive: string,
  target: string,
  limits: ZipLimits,
): Promise<Result<void, DomainError>> {
  const data = await readFile(archive);
  const entries = readCentralDirectory(data, limits);
  if (!entries.ok) return entries;
  for (const entry of entries.value) {
    const path = join(target, ...entry.segments);
    if (entry.directory) {
      await mkdir(path, { recursive: true });
      continue;
    }
    const content = await entryContent(data, entry);
    if (!content.ok) return content;
    await mkdir(join(target, ...entry.segments.slice(0, -1)), { recursive: true });
    await writeFile(path, content.value, { flag: "wx" });
  }
  return ok();
}

function readCentralDirectory(data: Buffer, limits: ZipLimits): Result<readonly ZipEntry[], DomainError> {
  const end = findEndRecord(data);
  if (end === undefined) return invalid("no end of central directory");
  const count = data.readUInt16LE(end + 10);
  const directorySize = data.readUInt32LE(end + 12);
  const directoryOffset = data.readUInt32LE(end + 16);
  if (count === 0xffff || directoryOffset === 0xffffffff) return invalid("Zip64 archives are not supported");
  if (count > limits.maxEntries) return invalid(`more than ${limits.maxEntries} entries`);
  if (directoryOffset + directorySize > end) return invalid("the central directory is out of range");
  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  let total = 0;
  let at = directoryOffset;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > end || data.readUInt32LE(at) !== CENTRAL_FILE_HEADER) return invalid("a damaged entry");
    const flags = data.readUInt16LE(at + 8);
    const nameLength = data.readUInt16LE(at + 28);
    const nameEnd = at + 46 + nameLength;
    if (nameEnd > end) return invalid("a damaged entry");
    const name = decodeName(data.subarray(at + 46, nameEnd), (flags & FLAG_UTF8) !== 0);
    if ((flags & FLAG_ENCRYPTED) !== 0) return invalid("encrypted entries are not supported", { name });
    const mode = data.readUInt32LE(at + 38) >>> 16;
    if ((mode & S_IFMT) === S_IFLNK) return invalid("links are not allowed", { name });
    const segments = name === undefined ? undefined : safeSegments(name);
    if (segments === undefined) return invalid("an entry name is not a safe relative path", { name });
    if (!segments.every(isPortable)) return invalid("an entry name cannot be stored on Windows", { name });
    // Compared case-folded: names that differ only in case are one file on a case-insensitive
    // filesystem (M5-24).
    const key = segments.join("/").toLowerCase();
    if (names.has(key)) return invalid("an entry appears twice", { name });
    names.add(key);
    const entry: ZipEntry = {
      segments,
      directory: name?.endsWith("/") === true,
      method: data.readUInt16LE(at + 10),
      crc: data.readUInt32LE(at + 16),
      compressedSize: data.readUInt32LE(at + 20),
      size: data.readUInt32LE(at + 24),
      localOffset: data.readUInt32LE(at + 42),
    };
    total += entry.size;
    if (total > limits.maxTotalBytes) return invalid(`more than ${limits.maxTotalBytes} bytes unpacked`);
    entries.push(entry);
    at = nameEnd + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  const clash = fileUsedAsFolder(entries);
  if (clash !== undefined) return invalid("an entry is both a file and a folder", { name: clash });
  return ok(entries);
}

function findEndRecord(data: Buffer): number | undefined {
  const lowest = Math.max(0, data.length - END_RECORD_SIZE - MAX_COMMENT);
  for (let at = data.length - END_RECORD_SIZE; at >= lowest; at -= 1) {
    if (data.readUInt32LE(at) === END_OF_CENTRAL_DIRECTORY) return at;
  }
  return undefined;
}

function decodeName(bytes: Uint8Array, utf8: boolean): string | undefined {
  // Names without the UTF-8 flag are accepted only in ASCII, where every code page agrees.
  if (!utf8 && bytes.some((byte) => byte > 0x7f)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** The path's segments, or `undefined` for anything that could leave the target folder. */
function safeSegments(name: string): readonly string[] | undefined {
  const trimmed = name.endsWith("/") ? name.slice(0, -1) : name;
  if (trimmed.length === 0 || trimmed.startsWith("/") || /[\\:\p{Cc}]/u.test(trimmed)) return undefined;
  const segments = trimmed.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..")
    ? segments
    : undefined;
}

/**
 * Whether every system stores the name as it is given. A plugin must run on each, and Windows would
 * drop a dot or space at the end without a word and write `NUL` to nowhere.
 */
function isPortable(name: string): boolean {
  const parsed = parseEntryName(name);
  return parsed.ok && nameProblem(parsed.value, WINDOWS_NAMES) === undefined;
}

async function entryContent(data: Buffer, entry: ZipEntry): Promise<Result<Buffer, DomainError>> {
  const name = entry.segments.join("/");
  const at = entry.localOffset;
  if (at + 30 > data.length || data.readUInt32LE(at) !== LOCAL_FILE_HEADER) {
    return invalid("a damaged entry", { name });
  }
  const start = at + 30 + data.readUInt16LE(at + 26) + data.readUInt16LE(at + 28);
  if (start + entry.compressedSize > data.length) return invalid("a damaged entry", { name });
  const stored = data.subarray(start, start + entry.compressedSize);
  let content: Buffer;
  if (entry.method === METHOD_STORED) {
    content = stored;
  } else if (entry.method === METHOD_DEFLATED) {
    try {
      // The declared size bounds the output, so a small entry cannot unpack into a huge one.
      content = await inflate(stored, { maxOutputLength: Math.max(1, entry.size) });
    } catch {
      return invalid("an entry cannot be unpacked", { name });
    }
  } else {
    return invalid("an entry uses an unsupported compression method", { name, method: entry.method });
  }
  if (content.length !== entry.size || crc32(content) !== entry.crc) {
    return invalid("an entry is damaged (size or checksum)", { name });
  }
  return ok(content);
}

/** A file entry another entry lies below (`a` and `a/b`), case-folded; `undefined` when none. */
function fileUsedAsFolder(entries: readonly ZipEntry[]): string | undefined {
  const folders = new Set<string>();
  for (const { segments } of entries) {
    for (let length = 1; length < segments.length; length += 1) {
      folders.add(segments.slice(0, length).join("/").toLowerCase());
    }
  }
  const file = entries.find(
    (entry) => !entry.directory && folders.has(entry.segments.join("/").toLowerCase()),
  );
  return file?.segments.join("/");
}
