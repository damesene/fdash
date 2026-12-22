import type { pluginRuntime } from "@fdash-app/contracts";
import type { FakeHostRecord } from "./fake-host.ts";
import type { FakeStreams } from "./fake-streams.ts";

type Invoke = <T>(
  method: string,
  params: readonly unknown[],
  run: (call: pluginRuntime.CallInfo) => T | Promise<T>,
) => Promise<T>;

/** A file opened by a VFS provider in the harness; paths are `/`-separated below the mount's root. */
export interface HarnessMount {
  readonly mountId: number;
  /** What `vfs.open` answered. */
  readonly info: pluginRuntime.MountInfo;
  stat(path: string): Promise<pluginRuntime.Entry>;
  /** Every entry of a folder, all pages. */
  list(path: string): Promise<pluginRuntime.Entry[]>;
  /** A file's bytes, collected from the stream the plugin writes. */
  read(path: string, range?: { readonly offset?: number; readonly length?: number }): Promise<Uint8Array>;
  close(): Promise<void>;
}

let nextMount = 1;

const segments = (path: string): pluginRuntime.PathSegment[] =>
  path
    .split("/")
    .filter((part) => part !== "")
    .map((val) => ({ tag: "text", val }));

/** Mounts `source` through the plugin's `vfs` export, as fdash opens an archive (`source.read` served from memory). */
export async function mountOf(deps: {
  readonly providerId: string;
  readonly source: Uint8Array;
  readonly sourceName: string;
  readonly record: FakeHostRecord;
  readonly streams: FakeStreams;
  readonly invoke: Invoke;
  readonly vfs: () => pluginRuntime.GuestVfs;
}): Promise<HarnessMount> {
  const { invoke, vfs } = deps;
  const mountId = nextMount;
  nextMount += 1;
  deps.record.sources.set(mountId, deps.source);
  const request = {
    mount: mountId,
    providerId: deps.providerId,
    sourceName: { tag: "text" as const, val: deps.sourceName },
    sourceSize: deps.source.length,
  };
  const info = await invoke("vfs.open", [request], (call) => vfs().open(call, request));
  return {
    mountId,
    info,
    stat: (path) => invoke("vfs.stat", [mountId, path], (call) => vfs().stat(call, mountId, segments(path))),
    async list(path) {
      const entries: pluginRuntime.Entry[] = [];
      let cursor: string | undefined;
      do {
        const page: pluginRuntime.Listing = await invoke("vfs.listDir", [mountId, path, cursor], (call) =>
          vfs().listDir(call, mountId, segments(path), cursor),
        );
        entries.push(...page.entries);
        cursor = page.cursor;
      } while (cursor !== undefined);
      return entries;
    },
    async read(path, range = {}) {
      const stream = await invoke("vfs.read", [mountId, path, range.offset, range.length], (call) =>
        vfs().read(call, mountId, segments(path), range.offset, range.length),
      );
      return deps.streams.collect(stream);
    },
    async close() {
      await invoke("vfs.close", [mountId], (call) => vfs().close(call, mountId));
      deps.record.sources.delete(mountId);
    },
  };
}
