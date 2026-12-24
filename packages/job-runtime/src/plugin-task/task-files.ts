import {
  fromRuntimePath,
  pumpToStream,
  RuntimeFailure,
  runtimeError,
  toRuntimeError,
} from "@fdash-app/adapters-node";
import {
  listAllEntries,
  type OutgoingBinaryStream,
  type RootRegistry,
  type VfsProvider,
} from "@fdash-app/application";
import type { pluginRuntime } from "@fdash-app/contracts";
import { toSegmentDto } from "@fdash-app/core-api/wire";
import { type DomainError, domainError, type Entry, err, type Result, type VfsPath } from "@fdash-app/domain";

/** Entries per `files.list-dir` page, so a page stays a small message. */
const LIST_PAGE_SIZE = 1_000;

/**
 * Listings kept between the pages of a `files.list-dir`, so a folder of n entries is read once,
 * not once per page (n / 1,000 times). A plugin that stops paging early leaves its listing here
 * until newer ones push it out.
 */
const OPEN_LISTINGS = 4;

/** Opens an outgoing binary stream on the link to the sandbox. */
export type OpenStream = () => OutgoingBinaryStream;

/**
 * Which provider serves a path, or why the plugin may not read it. A plugin task gets the roots
 * its registry holds; a plugin operation only its inputs, mounted ones included.
 */
export type FileScope = (
  path: VfsPath,
) => Result<VfsProvider, DomainError> | Promise<Result<VfsProvider, DomainError>>;

/** The roots of a registry (built from the job's readable `roots`); no mounts. */
export function registryScope(roots: RootRegistry): FileScope {
  return (path) => {
    if (path.mount !== undefined) {
      return err(domainError("UNSUPPORTED", "Plugin tasks cannot read inside archives yet"));
    }
    const provider = roots.provider(path.rootId);
    return provider.ok
      ? provider
      : err(domainError("PERMISSION_DENIED", "The plugin may not read this root"));
  };
}

/**
 * The `files` host import (ADR-0024): read-only access to what the scope allows. Bytes go over a
 * binary stream the worker fills while the plugin reads.
 */
export class TaskFiles {
  readonly #scope: FileScope;
  readonly #openStream: OpenStream;
  readonly #signal: AbortSignal;
  readonly #counted: ((bytes: number) => void) | undefined;
  /** Listings whose later pages are still to come, by path text (oldest first). */
  readonly #listings = new Map<string, readonly Entry[]>();

  /** `counted` hears the bytes of every file read, as they are read. */
  constructor(
    scope: FileScope,
    openStream: OpenStream,
    signal: AbortSignal,
    counted?: (bytes: number) => void,
  ) {
    this.#scope = scope;
    this.#openStream = openStream;
    this.#signal = signal;
    this.#counted = counted;
  }

  /**
   * Serves one `files` host import (`files.stat`, `files.listDir`, `files.read`) of a task or an
   * operation; `undefined` for any other method.
   */
  serve(method: string, params: Readonly<Record<string, unknown>>): Promise<unknown> | undefined {
    const path = params.path as pluginRuntime.VfsPath;
    switch (method) {
      case "files.stat":
        return this.stat(path);
      case "files.listDir":
        return this.listDir(path, params.cursor as string | undefined);
      case "files.read":
        return this.read(path, params.offset as number | undefined, params.length as number | undefined);
      default:
        return undefined;
    }
  }

  async stat(path: pluginRuntime.VfsPath): Promise<pluginRuntime.Entry> {
    const { provider, at } = await this.#resolve(path);
    const entry = await provider.stat(at);
    if (!entry.ok) throw new RuntimeFailure(toRuntimeError(entry.error));
    return toRuntimeEntry(entry.value);
  }

  async listDir(path: pluginRuntime.VfsPath, cursor?: string): Promise<pluginRuntime.Listing> {
    const { provider, at } = await this.#resolve(path);
    const start = cursor === undefined ? 0 : Number.parseInt(cursor, 10);
    if (!Number.isSafeInteger(start) || start < 0) {
      throw new RuntimeFailure(runtimeError("invalidInput", "Unknown listing cursor"));
    }
    const key = at.toString();
    const all = (start > 0 ? this.#listings.get(key) : undefined) ?? (await this.#list(provider, at));
    this.#listings.delete(key);
    const end = start + LIST_PAGE_SIZE;
    const entries = all.slice(start, end).map(toRuntimeEntry);
    if (end >= all.length) return { entries };
    this.#listings.set(key, all);
    for (const oldest of this.#listings.keys()) {
      if (this.#listings.size <= OPEN_LISTINGS) break;
      this.#listings.delete(oldest);
    }
    return { entries, cursor: String(end) };
  }

  /** The whole folder: a mount's provider may hand out pages of its own size. */
  async #list(provider: VfsProvider, at: VfsPath): Promise<readonly Entry[]> {
    const listing = await listAllEntries(provider, at, { signal: this.#signal });
    if (!listing.ok) throw new RuntimeFailure(toRuntimeError(listing.error));
    return listing.value;
  }

  async read(path: pluginRuntime.VfsPath, offset?: number, length?: number): Promise<number> {
    const { provider, at } = await this.#resolve(path);
    const startAt = offset ?? 0;
    const source = await provider.read(
      at,
      length === undefined ? { start: startAt } : { start: startAt, end: startAt + length },
    );
    if (!source.ok) throw new RuntimeFailure(toRuntimeError(source.error));
    const stream = this.#openStream();
    const counted = this.#counted;
    const bytes = counted === undefined ? source.value : counting(source.value, counted);
    void pumpToStream(bytes, stream, () => this.#signal.aborted);
    return stream.id;
  }

  async #resolve(path: pluginRuntime.VfsPath): Promise<{ provider: VfsProvider; at: VfsPath }> {
    const at = fromRuntimePath(path);
    if (!at.ok) throw new RuntimeFailure(toRuntimeError(at.error));
    const provider = await this.#scope(at.value);
    if (!provider.ok) throw new RuntimeFailure(toRuntimeError(provider.error));
    return { provider: provider.value, at: at.value };
  }
}

async function* counting(
  source: AsyncIterable<Uint8Array>,
  counted: (bytes: number) => void,
): AsyncGenerator<Uint8Array> {
  for await (const chunk of source) {
    counted(chunk.byteLength);
    yield chunk;
  }
}

function toRuntimeEntry(entry: Entry): pluginRuntime.Entry {
  const name = toSegmentDto(entry.name);
  return {
    name: typeof name === "string" ? { tag: "text", val: name } : { tag: "bytes", val: name.bytes },
    kind: entry.kind,
    ...(entry.size === undefined ? {} : { size: entry.size }),
    mtimeMs: entry.mtimeMs,
    ...(entry.childCount === undefined ? {} : { childCount: entry.childCount }),
  };
}
