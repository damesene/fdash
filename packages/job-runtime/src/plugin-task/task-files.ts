import {
  fromRuntimePath,
  RuntimeFailure,
  runtimeError,
  toRuntimeError,
  toSegmentDto,
} from "@fdash/adapters-node";
import type { OutgoingBinaryStream, RootRegistry, VfsProvider } from "@fdash/application";
import type { pluginRuntime } from "@fdash/contracts";
import type { Entry, VfsPath } from "@fdash/domain";

/** Entries per `files.list-dir` page, so a page stays a small message. */
const LIST_PAGE_SIZE = 1_000;

/** Opens an outgoing binary stream on the link to the sandbox. */
export type OpenStream = () => OutgoingBinaryStream;

/**
 * The `files` host import of a plugin task (ADR-0024): read-only access to the roots the task may
 * read (the registry holds only those, built from the job's `roots`). Paths inside mounts are not
 * offered to tasks yet. Bytes go over a binary stream the worker fills while the plugin reads.
 */
export class TaskFiles {
  readonly #roots: RootRegistry;
  readonly #openStream: OpenStream;
  readonly #signal: AbortSignal;

  constructor(roots: RootRegistry, openStream: OpenStream, signal: AbortSignal) {
    this.#roots = roots;
    this.#openStream = openStream;
    this.#signal = signal;
  }

  async stat(path: pluginRuntime.VfsPath): Promise<pluginRuntime.Entry> {
    const { provider, at } = this.#resolve(path);
    const entry = await provider.stat(at);
    if (!entry.ok) throw new RuntimeFailure(toRuntimeError(entry.error));
    return toRuntimeEntry(entry.value);
  }

  async listDir(path: pluginRuntime.VfsPath, cursor?: string): Promise<pluginRuntime.Listing> {
    const { provider, at } = this.#resolve(path);
    const start = cursor === undefined ? 0 : Number.parseInt(cursor, 10);
    if (!Number.isSafeInteger(start) || start < 0) {
      throw new RuntimeFailure(runtimeError("invalidInput", "Unknown listing cursor"));
    }
    const listing = await provider.list(at);
    if (!listing.ok) throw new RuntimeFailure(toRuntimeError(listing.error));
    const end = start + LIST_PAGE_SIZE;
    const entries = listing.value.entries.slice(start, end).map(toRuntimeEntry);
    return end < listing.value.entries.length ? { entries, cursor: String(end) } : { entries };
  }

  async read(path: pluginRuntime.VfsPath, offset?: number, length?: number): Promise<number> {
    const { provider, at } = this.#resolve(path);
    const startAt = offset ?? 0;
    const source = await provider.read(
      at,
      length === undefined ? { start: startAt } : { start: startAt, end: startAt + length },
    );
    if (!source.ok) throw new RuntimeFailure(toRuntimeError(source.error));
    const stream = this.#openStream();
    void pump(source.value, stream, this.#signal);
    return stream.id;
  }

  #resolve(path: pluginRuntime.VfsPath): { provider: VfsProvider; at: VfsPath } {
    const at = fromRuntimePath(path);
    if (!at.ok) throw new RuntimeFailure(toRuntimeError(at.error));
    if (at.value.mount !== undefined) {
      throw new RuntimeFailure(runtimeError("unsupported", "Plugin tasks cannot read inside mounts yet"));
    }
    const provider = this.#roots.provider(at.value.rootId);
    if (!provider.ok) {
      throw new RuntimeFailure(runtimeError("permissionDenied", "The plugin may not read this root"));
    }
    return { provider: provider.value, at: at.value };
  }
}

/** Copies a file's bytes into the stream with backpressure; a failure aborts the stream. */
async function pump(source: AsyncIterable<Uint8Array>, stream: OutgoingBinaryStream, signal: AbortSignal) {
  try {
    for await (const chunk of source) {
      if (signal.aborted) {
        stream.abort();
        return;
      }
      await stream.write(chunk);
    }
    await stream.end();
  } catch {
    stream.abort();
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
