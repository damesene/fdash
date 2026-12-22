import type { Entry, PathSegment, PluginModule, VfsPath } from "@fdash-app/plugin-sdk/server";
import { concat } from "../zip/test-support/zip-fixture.ts";

type Host = Parameters<PluginModule["create"]>[0];
type Node = Uint8Array | "dir";

const keyOf = (segments: readonly PathSegment[]) => segments.map((s) => `${s.tag}:${s.val}`).join("/");

interface Stream {
  chunks: Uint8Array[];
  finished: Promise<Uint8Array>;
  finish: (bytes: Uint8Array) => void;
  fail: (error: Error) => void;
}

/**
 * The host imports of a plugin over an in-memory folder (keyed by segments, root ignored): the
 * `source` of open mounts, read-only `files`, `outputs` that write into the same folder, `bytes`
 * streams both ways and recorded progress. What the zip plugin does not use throws.
 */
export function fakeHost(initial: Readonly<Record<string, Node>> = {}) {
  const tree = new Map<string, Node>();
  for (const [name, node] of Object.entries(initial)) {
    tree.set(keyOf(name.split("/").map((val) => ({ tag: "text", val }))), node);
  }
  const mounts = new Map<number, Uint8Array>();
  const streams = new Map<number, Stream>();
  const progress: unknown[] = [];
  const logs: string[] = [];
  let nextStream = 1;
  const open = (chunks: Uint8Array[] = []): number => {
    const id = nextStream;
    nextStream += 1;
    let finish: (bytes: Uint8Array) => void = () => undefined;
    let fail: (error: Error) => void = () => undefined;
    const finished = new Promise<Uint8Array>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    finished.catch(() => undefined);
    streams.set(id, { chunks, finished, finish, fail });
    return id;
  };
  const lookup = (path: VfsPath): Node => {
    const node = tree.get(keyOf(path.segments));
    if (node === undefined) throw Object.assign(new Error("Not found"), { code: "notFound" });
    return node;
  };
  const unused = () => {
    throw new Error("not used by the zip plugin");
  };
  const pendingOutputs: Promise<void>[] = [];
  const host = {
    log: { write: (_level: string, message: string) => void logs.push(message) },
    kv: { get: unused, set: unused, delete: unused, list: unused },
    settings: { get: unused },
    source: {
      read: async (_call: number, mount: number, offset: number, length: number) => {
        const bytes = mounts.get(mount);
        if (bytes === undefined) throw new Error("unknown mount");
        return open([bytes.slice(offset, offset + length)]);
      },
    },
    files: {
      stat: async (_call: number, path: VfsPath): Promise<Entry> => {
        const node = lookup(path);
        const name = path.segments.at(-1) ?? { tag: "text", val: "" };
        return node === "dir"
          ? { name, kind: "directory", mtimeMs: 0 }
          : { name, kind: "file", size: node.length, mtimeMs: 0 };
      },
      listDir: async (_call: number, path: VfsPath) => {
        const prefix = keyOf(path.segments);
        const entries: Entry[] = [];
        for (const [key, node] of tree) {
          const rest =
            prefix === "" ? key : key.startsWith(`${prefix}/`) ? key.slice(prefix.length + 1) : undefined;
          if (rest === undefined || rest === "" || rest.includes("/")) continue;
          const [tag, ...val] = rest.split(":");
          const name = { tag, val: val.join(":") } as PathSegment;
          entries.push(
            node === "dir"
              ? { name, kind: "directory", mtimeMs: 0 }
              : { name, kind: "file", size: node.length, mtimeMs: 0 },
          );
        }
        return { entries };
      },
      read: async (_call: number, path: VfsPath, offset?: number, length?: number) => {
        const node = lookup(path);
        if (node === "dir") throw new Error("a folder");
        const start = offset ?? 0;
        return open([node.slice(start, length === undefined ? undefined : start + length)]);
      },
    },
    outputs: {
      mkdir: async (_call: number, path: VfsPath) => void tree.set(keyOf(path.segments), "dir"),
      begin: async (_call: number, path: VfsPath, stream: number) => {
        const target = streams.get(stream);
        if (target === undefined) throw new Error("unknown stream");
        pendingOutputs.push(target.finished.then((bytes) => void tree.set(keyOf(path.segments), bytes)));
        return "write";
      },
    },
    job: { progress: (_call: number, update: unknown) => void progress.push(update), ask: unused },
    http: { fetch: unused },
    bytes: {
      open: async () => open(),
      read: async (stream: number) => streams.get(stream)?.chunks.shift() ?? new Uint8Array(),
      write: async (stream: number, chunk: Uint8Array) =>
        void streams.get(stream)?.chunks.push(chunk.slice()),
      finish: async (stream: number) => {
        const target = streams.get(stream);
        target?.finish(concat(...(target?.chunks ?? [])));
      },
      abort: (stream: number) => streams.get(stream)?.fail(new Error("aborted")),
      cancel: () => undefined,
    },
  };
  return {
    host: host as unknown as Host,
    tree,
    progress,
    logs,
    /** Makes `bytes` readable as the source of mount `id`. */
    mount: (id: number, bytes: Uint8Array) => mounts.set(id, bytes),
    /** The bytes written into an outgoing stream, once it finished. */
    written: (id: number) => streams.get(id)?.finished ?? Promise.reject(new Error("no stream")),
    file: (...names: string[]) => tree.get(keyOf(names.map((val) => ({ tag: "text", val })))),
    outputsDone: () => Promise.all(pendingOutputs),
  };
}

export const runtime = { signal: () => ({ aborted: false, onAbort: () => undefined }) };
export const caller = { userId: "owner", displayName: "Owner" };

export function path(...names: string[]): VfsPath {
  return { rootId: "media", mounts: [], segments: names.map((val) => ({ tag: "text", val })) };
}

export const text = (val: string): PathSegment => ({ tag: "text", val });
