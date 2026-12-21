import type { PathSegment } from "@fdash/plugin-sdk/server";
import type { ZipEntry, ZipIndex } from "./zip-entry.ts";

/** A file (or symbolic link) in the archive. */
export interface ZipFileNode {
  readonly kind: "file";
  readonly name: PathSegment;
  readonly entry: ZipEntry;
}

/** A directory: from its own entry, or implied by the paths of the entries below it. */
export interface ZipDirectoryNode {
  readonly kind: "directory";
  readonly name: PathSegment;
  /** The directory's own entry; `undefined` when only implied. */
  readonly entry: ZipEntry | undefined;
  /** From the directory's own entry; `undefined` when only implied. */
  readonly mtimeMs: number | undefined;
}

export type ZipTreeNode = ZipFileNode | ZipDirectoryNode;

interface Directory {
  kind: "directory";
  name: PathSegment;
  entry: ZipEntry | undefined;
  mtimeMs: number | undefined;
  children: Map<string, Directory | ZipFileNode>;
}

const ROOT_NAME: PathSegment = { tag: "text", val: "" };

function keyOf(segment: PathSegment): string {
  return `${segment.tag}:${segment.val}`;
}

function newDirectory(name: PathSegment): Directory {
  return { kind: "directory", name, entry: undefined, mtimeMs: undefined, children: new Map() };
}

/**
 * The archive as a folder tree. Children keep archive order; a later entry with the same name
 * replaces an earlier one, except that a directory is never replaced by a file. Unsafe entries and
 * files shadowed by a directory of the same name are left out and counted in `skipped`.
 */
export class ZipTree {
  readonly #root = newDirectory(ROOT_NAME);
  #skipped = 0;

  constructor(index: ZipIndex) {
    for (const entry of index.entries) this.#add(entry);
  }

  /** Entries left out: unsafe names and files shadowed by a directory. */
  get skipped(): number {
    return this.#skipped;
  }

  /** The node at `segments`; the empty path is the root directory. */
  node(segments: readonly PathSegment[]): ZipTreeNode | undefined {
    let current: Directory | ZipFileNode = this.#root;
    for (const segment of segments) {
      if (current.kind !== "directory") return undefined;
      const next: Directory | ZipFileNode | undefined = current.children.get(keyOf(segment));
      if (next === undefined) return undefined;
      current = next;
    }
    return current.kind === "directory" ? toPublic(current) : current;
  }

  /** The direct children of the directory at `segments`, or `undefined` if it is not a directory. */
  children(segments: readonly PathSegment[]): ZipTreeNode[] | undefined {
    const directory = this.#directory(segments);
    if (directory === undefined) return undefined;
    return Array.from(directory.children.values(), (child) =>
      child.kind === "directory" ? toPublic(child) : child,
    );
  }

  #directory(segments: readonly PathSegment[]): Directory | undefined {
    let current = this.#root;
    for (const segment of segments) {
      const next = current.children.get(keyOf(segment));
      if (next?.kind !== "directory") return undefined;
      current = next;
    }
    return current;
  }

  #add(entry: ZipEntry): void {
    if (entry.unsafe || entry.segments.length === 0) {
      this.#skipped++;
      return;
    }
    let parent = this.#root;
    const last = entry.segments.length - 1;
    for (let i = 0; i < last; i++) parent = this.#ensureDirectory(parent, entry.segments[i] as PathSegment);
    const name = entry.segments[last] as PathSegment;
    if (entry.isDirectory) {
      const directory = this.#ensureDirectory(parent, name);
      directory.entry = entry;
      directory.mtimeMs = entry.mtimeMs;
      return;
    }
    const existing = parent.children.get(keyOf(name));
    if (existing?.kind === "directory") {
      this.#skipped++;
      return;
    }
    parent.children.set(keyOf(name), { kind: "file", name, entry });
  }

  #ensureDirectory(parent: Directory, name: PathSegment): Directory {
    const key = keyOf(name);
    const existing = parent.children.get(key);
    if (existing?.kind === "directory") return existing;
    if (existing !== undefined) this.#skipped++;
    const directory = newDirectory(name);
    parent.children.set(key, directory);
    return directory;
  }
}

function toPublic(directory: Directory): ZipDirectoryNode {
  return { kind: "directory", name: directory.name, entry: directory.entry, mtimeMs: directory.mtimeMs };
}
