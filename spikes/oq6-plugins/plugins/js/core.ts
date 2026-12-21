/**
 * Spike plugin logic in TypeScript, shared by every JavaScript build. The types mirror the WIT world
 * (`wit/plugin.wit`); `schema/` shows how both can come from one definition.
 */

export interface Entry {
  name: string;
  size: number;
  isDir: boolean;
}

export type OpKind = "mkdir" | "move";

export interface Operation {
  kind: OpKind;
  source: string[];
  target: string[];
}

export interface ImageInfo {
  format: string;
  width: number;
  height: number;
}

export interface StreamingHash {
  update(chunk: Uint8Array): void;
  digestHex(): string;
}

export interface Plugin {
  ping(n: number): number;
  hashBegin(): number;
  hashUpdate(handle: number, chunk: Uint8Array): void;
  hashFinish(handle: number): string;
  imageInfo(header: Uint8Array): ImageInfo | undefined;
  plan(entries: Entry[]): Operation[];
  planJson(entries: string): string;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function be32(b: Uint8Array, at: number): number | undefined {
  if (at + 4 > b.length) return undefined;
  return (
    ((b[at] ?? 0) * 0x1000000 + (((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0))) >>> 0
  );
}

function be16(b: Uint8Array, at: number): number | undefined {
  if (at + 2 > b.length) return undefined;
  return ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
}

function pngInfo(b: Uint8Array): ImageInfo | undefined {
  if (!PNG_SIGNATURE.every((v, i) => b[i] === v)) return undefined;
  if (String.fromCharCode(b[12] ?? 0, b[13] ?? 0, b[14] ?? 0, b[15] ?? 0) !== "IHDR") return undefined;
  const width = be32(b, 16);
  const height = be32(b, 20);
  return width === undefined || height === undefined ? undefined : { format: "png", width, height };
}

function jpegInfo(b: Uint8Array): ImageInfo | undefined {
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return undefined;
    const marker = b[i + 1] ?? 0;
    const len = be16(b, i + 2);
    if (len === undefined) return undefined;
    const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (sof) {
      const height = be16(b, i + 5);
      const width = be16(b, i + 7);
      return width === undefined || height === undefined ? undefined : { format: "jpeg", width, height };
    }
    i += 2 + len;
  }
  return undefined;
}

function extensionFolder(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 && i + 1 < name.length ? name.slice(i + 1).toLowerCase() : "no-extension";
}

/**
 * Byte-wise UTF-8 ordering, the same as Rust's `BTreeSet<String>`, so all builds return equal plans.
 * Code point order equals UTF-8 byte order; TextEncoder is avoided because the QuickJS Wasm backend
 * does not provide it.
 */
function compareUtf8(a: string, b: string): number {
  const ca = Array.from(a, (ch) => ch.codePointAt(0) ?? 0);
  const cb = Array.from(b, (ch) => ch.codePointAt(0) ?? 0);
  const n = Math.min(ca.length, cb.length);
  for (let i = 0; i < n; i++) {
    const d = (ca[i] ?? 0) - (cb[i] ?? 0);
    if (d !== 0) return d;
  }
  return ca.length - cb.length;
}

export function createPlugin(newHash: () => StreamingHash): Plugin {
  const hashes = new Map<number, StreamingHash>();
  let next = 1;
  const plugin: Plugin = {
    ping: (n) => (n + 1) >>> 0,
    hashBegin() {
      const id = next++;
      hashes.set(id, newHash());
      return id;
    },
    hashUpdate(handle, chunk) {
      hashes.get(handle)?.update(chunk);
    },
    hashFinish(handle) {
      const h = hashes.get(handle);
      hashes.delete(handle);
      return h === undefined ? "" : h.digestHex();
    },
    imageInfo: (header) => pngInfo(header) ?? jpegInfo(header),
    plan(entries) {
      const folders = new Set<string>();
      const moves: Operation[] = [];
      for (const e of entries) {
        if (e.isDir) continue;
        const folder = extensionFolder(e.name);
        folders.add(folder);
        moves.push({ kind: "move", source: [e.name], target: [folder, e.name] });
      }
      const mkdirs: Operation[] = [...folders]
        .sort(compareUtf8)
        .map((f) => ({ kind: "mkdir", source: [], target: [f] }));
      return [...mkdirs, ...moves];
    },
    planJson(entries) {
      return JSON.stringify(plugin.plan(JSON.parse(entries) as Entry[]));
    },
  };
  return plugin;
}
