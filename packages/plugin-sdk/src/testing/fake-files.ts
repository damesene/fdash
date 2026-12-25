import type { pluginRuntime } from "@fdash-app/contracts";
import { pluginError } from "../plugin-error.ts";
import { utf8Bytes } from "../utf8.ts";

type Entry = pluginRuntime.Entry;
type VfsPath = pluginRuntime.VfsPath;

/**
 * Files of a fake root, by `/`-separated path below it: text (stored as UTF-8) or bytes. A key that
 * ends with `/` is an empty folder; the folders above every key exist without being listed.
 * `{ "notes/a.txt": "hello", "photos/": "" }`
 */
export type FakeFileTree = Readonly<Record<string, string | Uint8Array>>;

/** Entries per `files.list-dir` page, like the core pages a folder. */
const PAGE_SIZE = 1_000;

/**
 * A read-only folder tree in memory, served as the `files` host import. A path matches by its
 * segments' values: a segment that is not UTF-8 (`{ tag: "bytes", val: "<base64>" }`) matches the
 * key part equal to its base64 text.
 */
export class FakeFiles {
  readonly rootId: string;
  readonly #nodes = new Map<string, Uint8Array | "dir">([["", "dir"]]);
  readonly #mtimeMs: number;
  readonly #writable: boolean;

  constructor(rootId: string, tree: FakeFileTree, mtimeMs: number, writable: boolean) {
    this.rootId = rootId;
    this.#mtimeMs = mtimeMs;
    this.#writable = writable;
    for (const [key, content] of Object.entries(tree)) {
      const folder = key.endsWith("/");
      const parts = key.split("/").filter((part) => part !== "");
      for (let depth = 1; depth < parts.length; depth += 1)
        this.#nodes.set(parts.slice(0, depth).join("/"), "dir");
      this.#nodes.set(
        parts.join("/"),
        folder ? "dir" : typeof content === "string" ? utf8Bytes(content) : content,
      );
    }
  }

  /** The path of `text` (`notes/a.txt`, empty for the root) in this root. */
  path(text: string): VfsPath {
    return {
      rootId: this.rootId,
      mounts: [],
      segments: text
        .split("/")
        .filter((part) => part !== "")
        .map((val) => ({ tag: "text", val })),
    };
  }

  stat(path: VfsPath): Entry {
    const key = this.#key(path);
    const entry = this.#entry(key, this.#node(key));
    return entry.kind === "directory" ? { ...entry, writable: this.#writable } : entry;
  }

  list(path: VfsPath, cursor: string | undefined): pluginRuntime.Listing {
    const key = this.#key(path);
    if (this.#node(key) !== "dir") throw pluginError("notADirectory", `'${key}' is not a folder`);
    const prefix = key === "" ? "" : `${key}/`;
    const children = [...this.#nodes.keys()]
      .filter(
        (child) => child.startsWith(prefix) && child !== key && !child.slice(prefix.length).includes("/"),
      )
      .sort();
    const start = cursor === undefined ? 0 : Number.parseInt(cursor, 10);
    const end = start + PAGE_SIZE;
    const entries = children.slice(start, end).map((child) => this.#entry(child, this.#node(child)));
    return end < children.length ? { entries, cursor: String(end) } : { entries };
  }

  read(path: VfsPath, offset = 0, length?: number): Uint8Array {
    const key = this.#key(path);
    const node = this.#node(key);
    if (node === "dir") throw pluginError("invalidInput", `'${key}' is a folder`);
    return node.slice(offset, length === undefined ? undefined : offset + length);
  }

  #key(path: VfsPath): string {
    if (path.rootId !== this.rootId) throw pluginError("notFound", `No root '${path.rootId}'`);
    if (path.mounts.length > 0) throw pluginError("unsupported", "The fake files have no mounted archives");
    return path.segments.map((segment) => segment.val).join("/");
  }

  #node(key: string): Uint8Array | "dir" {
    const node = this.#nodes.get(key);
    if (node === undefined) throw pluginError("notFound", `'${key}' does not exist`);
    return node;
  }

  #entry(key: string, node: Uint8Array | "dir"): Entry {
    const name = {
      tag: "text" as const,
      val: key === "" ? this.rootId : key.slice(key.lastIndexOf("/") + 1),
    };
    return node === "dir"
      ? { name, kind: "directory", mtimeMs: this.#mtimeMs }
      : { name, kind: "file", size: node.length, mtimeMs: this.#mtimeMs };
  }
}
