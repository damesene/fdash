import {
  type DomainError,
  domainError,
  type EntryName,
  err,
  ok,
  type RenditionFormat,
  type Result,
  type UserIdentity,
  type VfsPath,
} from "@fdash-app/domain";
import type { Logger } from "../ports/logger.ts";
import type { PluginGuestCall, PluginGuestResults } from "../ports/plugin-host-pool.ts";
import type { RenditionCache, RenditionInfo } from "../ports/rendition-cache.ts";
import type { VfsProvider } from "../ports/vfs-provider.ts";
import type { RenditionProvider } from "./file-roles.ts";

/** The most bytes a rendition may have (a 2048 px PNG with alpha stays far below). */
const MAX_RENDITION_BYTES = 32 * 1024 * 1024;

/** What renditions are asked in: WebP first (it keeps alpha), the others as fallbacks. */
const RENDITION_OUTPUT_FORMATS: readonly RenditionFormat[] = ["webp", "jpeg", "png"];

/** Plugin errors that mean "this file cannot be rendered", remembered as failures (ADR-0034). */
const EXPECTED_FAILURES = new Set(["unsupported", "invalidInput", "notFound"]);

/** A cache that keeps nothing: renditions are made on every read (a core without a cache folder). */
export const NO_RENDITION_CACHE: RenditionCache = {
  lookup: async () => new Map(),
  read: async () => err(domainError("NOT_FOUND", "Renditions are not cached")),
  store: async () => ok(undefined),
  storeFailure: async () => undefined,
};

/** A file as a rendition is made of it: its identity is part of the cache key. */
interface RenditionSource {
  readonly path: VfsPath;
  readonly name: EntryName;
  readonly size: number;
  readonly mtimeMs: number;
}

/** One rendition to make: the file, its provider and the size bucket. */
export interface RenditionRequest {
  readonly source: RenditionSource;
  readonly provider: RenditionProvider;
  readonly edge: number;
}

/** The cache key of a rendition (ADR-0034): file identity, plugin and version, size, format. */
export function renditionKey(request: RenditionRequest): string {
  const { source, provider, edge } = request;
  return JSON.stringify([
    source.path.toString(),
    source.size,
    source.mtimeMs,
    provider.pluginId,
    provider.version,
    provider.renditionId,
    edge,
    RENDITION_OUTPUT_FORMATS.join("|"),
  ]);
}

export interface RenditionRendererDeps {
  readonly pluginHosts: {
    call<C extends PluginGuestCall>(
      pluginId: string,
      call: C,
      caller: UserIdentity,
    ): Promise<Result<PluginGuestResults[C["method"]], DomainError>>;
    /** Restarts a plugin's host before its next call (after a failed render). */
    recycle?(pluginId: string): Promise<void>;
  };
  readonly cache: RenditionCache;
  readonly logger: Logger;
  /** Files above this are not given to the plugin. */
  readonly maxInputBytes: number;
}

type Rendered = Result<{ readonly info: RenditionInfo; readonly bytes: Uint8Array }, DomainError>;

/**
 * Makes renditions with their plugins (ADR-0034): one render at a time per plugin (a WebAssembly
 * codec holds a whole image in memory), requests for the same key share one render, a request whose
 * caller went away before its turn is dropped, results and expected failures are cached, and the
 * plugin's host is restarted after any failed render so a wedged or bloated codec never serves the
 * next one.
 */
export class RenditionRenderer {
  readonly #deps: RenditionRendererDeps;
  /** The tail of each plugin's queue. */
  readonly #queues = new Map<string, Promise<unknown>>();
  readonly #inFlight = new Map<string, Promise<Rendered>>();
  #nextSource = 0x8000_0000;

  constructor(deps: RenditionRendererDeps) {
    this.#deps = deps;
  }

  /**
   * The rendition's bytes, made now. `wanted()` is asked when its turn comes: false drops the
   * request with `CANCELLED` (the image left the screen).
   */
  render(
    identity: UserIdentity,
    request: RenditionRequest,
    provider: VfsProvider,
    wanted: () => boolean,
  ): Promise<Rendered> {
    const key = renditionKey(request);
    const running = this.#inFlight.get(key);
    if (running !== undefined) return running;
    const { pluginId } = request.provider;
    const turn = (this.#queues.get(pluginId) ?? Promise.resolve()).then(() =>
      wanted()
        ? this.#make(identity, request, provider, key)
        : err(domainError("CANCELLED", "The rendition is no longer needed")),
    );
    const settled = turn.finally(() => {
      if (this.#inFlight.get(key) === settled) this.#inFlight.delete(key);
      if (this.#queues.get(pluginId) === settled) this.#queues.delete(pluginId);
    });
    this.#queues.set(pluginId, settled);
    this.#inFlight.set(key, settled);
    return settled;
  }

  async #make(
    identity: UserIdentity,
    request: RenditionRequest,
    provider: VfsProvider,
    key: string,
  ): Promise<Rendered> {
    const { source, provider: plugin, edge } = request;
    if (source.size > this.#deps.maxInputBytes) {
      return this.#failed(key, "tooLarge", `The file is larger than ${this.#deps.maxInputBytes} bytes`);
    }
    const id = this.#nextSource;
    this.#nextSource = id >= 0xffff_ffff ? 0x8000_0000 : id + 1;
    const answer = await this.#deps.pluginHosts.call(
      plugin.pluginId,
      {
        method: "renditions.render",
        renditionId: plugin.renditionId,
        source: {
          id,
          source: {
            read: (offset, length) => provider.read(source.path, { start: offset, end: offset + length }),
          },
        },
        sourceName: source.name,
        sourceSize: source.size,
        maxEdge: edge,
        formats: RENDITION_OUTPUT_FORMATS,
      },
      identity,
    );
    if (!answer.ok) return this.#pluginFailed(key, plugin.pluginId, answer.error);
    const { bytes: stream, ...rest } = answer.value;
    const collected = await collect(stream);
    if (!collected.ok) return this.#pluginFailed(key, plugin.pluginId, collected.error);
    const info: RenditionInfo = {
      format: rest.format,
      width: rest.width,
      height: rest.height,
      ...(rest.sourceSize === undefined ? {} : { sourceSize: rest.sourceSize }),
      ...(rest.placeholder === undefined ? {} : { placeholder: rest.placeholder }),
    };
    const stored = await this.#deps.cache.store(key, info, collected.value);
    if (!stored.ok) {
      this.#deps.logger.warn("A rendition could not be cached", {
        pluginId: plugin.pluginId,
        reason: stored.error.message,
      });
    }
    return ok({ info, bytes: collected.value });
  }

  async #pluginFailed(key: string, pluginId: string, error: DomainError): Promise<Rendered> {
    const reason = typeof error.details?.reason === "string" ? error.details.reason : error.code;
    // A timeout already stopped the host; any other failure restarts it before the next render.
    if (reason !== "timeout") await this.#deps.pluginHosts.recycle?.(pluginId);
    if (EXPECTED_FAILURES.has(reason)) return this.#failed(key, reason, error.message);
    this.#deps.logger.warn("A rendition failed", { pluginId, reason });
    return err(error);
  }

  async #failed(key: string, reason: string, message: string): Promise<Rendered> {
    await this.#deps.cache.storeFailure(key, reason);
    return err(domainError("UNSUPPORTED", message, { reason }));
  }
}

/** A plugin's stream as one buffer, at most {@link MAX_RENDITION_BYTES}. */
async function collect(stream: AsyncIterable<Uint8Array>): Promise<Result<Uint8Array, DomainError>> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for await (const chunk of stream) {
      total += chunk.length;
      if (total > MAX_RENDITION_BYTES) {
        return err(domainError("PLUGIN_ERROR", "The rendition is too large", { reason: "invalidInput" }));
      }
      chunks.push(chunk);
    }
  } catch (error) {
    const domain = (error as { error?: DomainError }).error;
    return err(domain ?? domainError("PLUGIN_ERROR", "The rendition's stream failed"));
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return ok(bytes);
}
