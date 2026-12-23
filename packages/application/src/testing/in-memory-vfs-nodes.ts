import { type Entry, type EntryName, isHiddenName, type VfsPath } from "@fdash-app/domain";

/** The tree of `InMemoryVfs`: directories, files and symlinks, keyed by (folded) name. */

export interface FileNode {
  readonly kind: "file";
  name: EntryName;
  content: Uint8Array;
  mtimeMs: number;
  mode?: number;
}

interface SymlinkNode {
  readonly kind: "symlink";
  name: EntryName;
  mtimeMs: number;
  readonly target: VfsPath;
}

export interface DirNode {
  readonly kind: "directory";
  name: EntryName;
  mtimeMs: number;
  readonly children: Map<string, Node>;
}

export type Node = FileNode | DirNode | SymlinkNode;

const CHUNK = 64 * 1024;

/** The `Entry` of `node` at `path`; a directory reports its number of children. */
export function entryOf(path: VfsPath, node: Node): Entry {
  const name = path.name ?? ("" as EntryName);
  const base = { path, name, mtimeMs: node.mtimeMs, isHidden: path.isRoot ? false : isHiddenName(name) };
  switch (node.kind) {
    case "file":
      return {
        ...base,
        kind: "file",
        size: node.content.byteLength,
        ...(node.mode === undefined ? {} : { mode: node.mode }),
      };
    case "directory":
      return { ...base, kind: "directory", childCount: node.children.size };
    case "symlink":
      return { ...base, kind: "symlink", symlink: { target: node.target } };
  }
}

const identities = new WeakMap<Node, string>();
let lastIdentity = 0;

/** `Entry.identity` of a node: it keeps it when it is renamed or moved. */
export function identityOf(node: Node): string {
  const known = identities.get(node);
  if (known !== undefined) return known;
  lastIdentity += 1;
  const identity = `memory:${lastIdentity}`;
  identities.set(node, identity);
  return identity;
}

const births = new WeakMap<Node, string>();
let lastBirth = 0;

/** `Entry.born` of a node: its own, whatever identity it has. */
export function bornOf(node: Node): string {
  const known = births.get(node);
  if (known !== undefined) return known;
  lastBirth += 1;
  births.set(node, String(lastBirth));
  return String(lastBirth);
}

/** Gives `node` the number another one had, as a filesystem does with the number of a deleted file. */
export function reuseIdentity(node: Node, identity: string): void {
  identities.set(node, identity);
}

/** Bytes of file content in the tree below `node`. */
export function usedBytes(node: Node): number {
  if (node.kind === "file") {
    return node.content.byteLength;
  }
  if (node.kind === "symlink") {
    return 0;
  }
  let total = 0;
  for (const child of node.children.values()) {
    total += usedBytes(child);
  }
  return total;
}

/** `parts` (of `size` bytes together) as one array. */
export function concatBytes(parts: readonly Uint8Array[], size: number): Uint8Array {
  const content = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    content.set(part, offset);
    offset += part.byteLength;
  }
  return content;
}

/** `bytes` as a `ByteSource` of chunks. */
export async function* chunks(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  for (let offset = 0; offset < bytes.byteLength; offset += CHUNK) {
    yield bytes.slice(offset, offset + CHUNK);
  }
}
