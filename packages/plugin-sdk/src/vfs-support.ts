import type { PluginModule, pluginRuntime } from "@fdash-app/contracts";
import type { CallContext } from "./call-context.ts";
import { pluginError } from "./plugin-error.ts";
import { pumpOut } from "./streams.ts";

type Host = Parameters<PluginModule["create"]>[0];
type PathSegment = pluginRuntime.PathSegment;

/** Entries per `vfs.list-dir` page, so a page stays a small message. */
const LIST_PAGE_SIZE = 1_000;

/**
 * The file a provider opened (an archive), read at any offset through fdash, also when it lies
 * inside another archive. The plugin never gets an OS path.
 */
export interface VfsSource {
  readonly name: PathSegment;
  readonly size: number;
  /** Up to `length` bytes from `offset`; fewer only at the end of the file. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** An opened file, browsed like a read-only folder. Paths are relative to its root (empty: the root). */
export interface MountedFolder {
  stat(path: readonly PathSegment[]): pluginRuntime.Entry | Promise<pluginRuntime.Entry>;
  /** Every entry of a folder; the SDK pages it. */
  list(
    path: readonly PathSegment[],
  ): readonly pluginRuntime.Entry[] | Promise<readonly pluginRuntime.Entry[]>;
  /** A file's bytes from `offset`, at most `length`; the SDK streams them to fdash. */
  read(
    path: readonly PathSegment[],
    range: { readonly offset?: number; readonly length?: number },
  ): AsyncIterable<Uint8Array>;
  close?(): void | Promise<void>;
}

/** A VFS provider (manifest `contributes.vfsProviders`): opens matching files as folders. */
export interface VfsProviderDefinition {
  open(source: VfsSource, ctx: CallContext): MountedFolder | Promise<MountedFolder>;
}

/** The guest `vfs` export over the plugin's provider definitions. */
export function vfsExport(
  host: Host,
  providers: Readonly<Record<string, VfsProviderDefinition>>,
  context: (call: pluginRuntime.CallInfo) => CallContext,
): pluginRuntime.GuestVfs {
  const mounts = new Map<number, MountedFolder>();
  /** Listings by mount and folder while their pages are fetched. */
  const pages = new Map<string, readonly pluginRuntime.Entry[]>();
  const mounted = (mount: number): MountedFolder => {
    const folder = mounts.get(mount);
    if (folder === undefined) throw pluginError("notFound", "This mount is not open");
    return folder;
  };
  return {
    async open(call, request) {
      const provider = Object.hasOwn(providers, request.providerId)
        ? providers[request.providerId]
        : undefined;
      if (provider === undefined)
        throw pluginError("unsupported", `Unknown provider '${request.providerId}'`);
      const source: VfsSource = {
        name: request.sourceName,
        size: request.sourceSize,
        read: (offset, length) => readSource(host, call.id, request.mount, offset, length),
      };
      mounts.set(request.mount, await provider.open(source, context(call)));
      return {};
    },
    stat: async (_call, mount, path) => mounted(mount).stat(path),
    async listDir(_call, mount, path, cursor) {
      const key = `${mount}:${JSON.stringify(path)}`;
      const entries = cursor === undefined ? await mounted(mount).list(path) : pages.get(key);
      if (entries === undefined) throw pluginError("invalidInput", "Unknown listing cursor");
      const start = cursor === undefined ? 0 : Number.parseInt(cursor, 10);
      const end = start + LIST_PAGE_SIZE;
      if (end >= entries.length) {
        pages.delete(key);
        return { entries: entries.slice(start) };
      }
      pages.set(key, entries);
      return { entries: entries.slice(start, end), cursor: String(end) };
    },
    async read(call, mount, path, offset, length) {
      const data = mounted(mount).read(path, {
        ...(offset === undefined ? {} : { offset }),
        ...(length === undefined ? {} : { length }),
      });
      const stream = await host.bytes.open(call.id);
      // The bytes follow after the answer; a failure aborts the stream, which fdash reports.
      pumpOut(host, stream, data).catch(() => undefined);
      return stream;
    },
    async close(_call, mount) {
      const folder = mounts.get(mount);
      mounts.delete(mount);
      for (const key of pages.keys()) if (key.startsWith(`${mount}:`)) pages.delete(key);
      await folder?.close?.();
    },
  };
}

/** `source.read` collected into one buffer (the caller asks for bounded ranges); also renditions. */
export async function readSource(
  host: Host,
  call: number,
  mount: number,
  offset: number,
  length: number,
): Promise<Uint8Array> {
  const stream = await host.source.read(call, mount, offset, length);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const chunk = await host.bytes.read(stream, 1 << 20);
    if (chunk.length === 0) break;
    chunks.push(chunk);
    total += chunk.length;
  }
  if (chunks.length === 1 && chunks[0] !== undefined) return chunks[0];
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}
