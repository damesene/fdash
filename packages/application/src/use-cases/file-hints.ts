import {
  CONTENT_PROBE_BYTES,
  type DomainError,
  domainError,
  type Entry,
  err,
  ok,
  type PixelSize,
  probeContent,
  RENDITION_BUCKETS,
  type Result,
  renditionBucketFor,
  type UserIdentity,
  type VfsPath,
} from "@fdash-app/domain";
import type { PluginView } from "../plugins.ts";
import type { Clock } from "../ports/clock.ts";
import type { RenditionCache } from "../ports/rendition-cache.ts";
import type { UrlSigner } from "../ports/url-signer.ts";
import type { VfsProvider } from "../ports/vfs-provider.ts";
import { type CachedFacts, cachedFacts } from "../renditions/cached-facts.ts";
import {
  contentCandidates,
  fileTypesOf,
  pluginsFingerprint,
  providerFor,
  renditionProviders,
  wrongExtensionCandidates,
} from "../renditions/file-roles.ts";
import {
  type RenditionRenderer,
  type RenditionRequest,
  renditionKey,
} from "../renditions/rendition-renderer.ts";
import { signRenditionToken } from "../renditions/rendition-token.ts";
import { type ReadDeps, readableProvider } from "./read-access.ts";

/** The most items one request asks about (the contract's `MAX_FILE_HINTS`; a core-api test keeps them equal). */
export const MAX_FILE_HINTS = 200;
/** Probe answers kept; the oldest go first. */
const PROBE_CACHE_SIZE = 20_000;

export interface FileHintRequest {
  readonly path: VfsPath;
  readonly probe?: boolean;
  /**
   * With `probe`: when no type declaring the extension matches, also try the other types' magic
   * rules, so a wrong extension is found (opening a file, Info).
   */
  readonly anyType?: boolean;
  readonly rendition?: boolean;
  /**
   * With `rendition`: when the cache knows no placeholder of the file, make its smallest rendition
   * now, so the answer carries the placeholder and the source's pixel size (a viewer opening a
   * file, whether or not a list showed thumbnails). At most one item per request.
   */
  readonly facts?: boolean;
}

/**
 * A rendition's state at the asked size. `ready` and `available` carry what the cache knows of the
 * file at any size: a placeholder and the source image's pixel size (ADR-0034, viewer use).
 */
export type RenditionHint =
  | ({ readonly state: "ready" | "available"; readonly token: string; readonly edge: number } & {
      readonly placeholder?: { readonly format: string; readonly value: string };
      readonly pixelSize?: PixelSize;
    })
  | { readonly state: "failed"; readonly edge: number }
  | { readonly state: "none" };

export interface FileHint {
  /** Asked with `probe`: the matched file type, `null` for none. */
  readonly contentType?: string | null;
  readonly rendition?: RenditionHint;
  /** The item could not be stated (gone, not a file): its error code. */
  readonly error?: string;
}

export interface FileHintDeps extends ReadDeps {
  readonly plugins: { list(): Promise<Result<readonly PluginView[], DomainError>> };
  readonly renditionCache: RenditionCache;
  readonly urlSigner: UrlSigner;
  /** Tokens expire a day after they are made at the latest. */
  readonly clock: Clock;
  /** Makes the smallest rendition for an item asking `facts`. */
  readonly renditions: Pick<RenditionRenderer, "render">;
}

/**
 * Hints for the rows a list shows (ADR-0034): the content probe for files whose extension is
 * missing or ambiguous (at most the first 8 KiB, rules of the enabled plugins' file types,
 * evaluated by the core; answers cached by file identity and plugin set), and per file the
 * rendition's state at the size bucket for `edge`, its token and its cached placeholder. Plugin
 * code runs only for the one item that asks `facts` (at most one per request): its smallest
 * rendition is made when no placeholder is cached. Every other rendition is made when its token is
 * read. Each path is read-checked;
 * a path the caller may not read fails the request, a file that is gone only its item.
 */
export class GetFileHints {
  readonly #deps: FileHintDeps;
  readonly #probes = new Map<string, string | null>();

  constructor(deps: FileHintDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    items: readonly FileHintRequest[],
    edge: number,
  ): Promise<Result<readonly FileHint[], DomainError>> {
    if (items.length > MAX_FILE_HINTS) {
      return err(domainError("VALIDATION_ERROR", `At most ${MAX_FILE_HINTS} items at once`, {}));
    }
    if (items.filter((item) => item.facts === true).length > 1) {
      return err(domainError("VALIDATION_ERROR", "At most one item may ask for facts", {}));
    }
    const plugins = await this.#deps.plugins.list();
    if (!plugins.ok) return plugins;
    const providers = renditionProviders(plugins.value);
    const fingerprint = pluginsFingerprint(plugins.value);
    const bucket = renditionBucketFor(edge);
    const hints: FileHint[] = [];
    const pending: {
      readonly index: number;
      readonly token: string;
      /** The file's cache keys by bucket, the asked bucket first. */
      readonly keys: readonly { readonly edge: number; readonly key: string }[];
      /** Asked with `facts`: the smallest rendition to make when no placeholder is cached. */
      readonly smallest?: { readonly request: RenditionRequest; readonly provider: VfsProvider };
    }[] = [];
    for (const item of items) {
      const provider = await readableProvider(this.#deps, identity, item.path);
      if (!provider.ok && provider.error.code === "PERMISSION_DENIED") return provider;
      const entry = provider.ok ? await provider.value.stat(item.path) : provider;
      if (!entry.ok || !provider.ok || entry.value.kind !== "file") {
        hints.push({ error: entry.ok ? "NOT_A_FILE" : entry.error.code });
        continue;
      }
      const file = entry.value;
      const contentType =
        item.probe === true
          ? await this.#probe(provider.value, item.path, file, plugins.value, {
              fingerprint,
              anyType: item.anyType === true,
            })
          : undefined;
      const hint: { contentType?: string | null; rendition?: RenditionHint } =
        contentType === undefined ? {} : { contentType };
      if (item.rendition === true) {
        const name: string = file.name;
        const probed = contentType === undefined || contentType === null ? undefined : contentType;
        const types = { ids: fileTypesOf(name, probed, plugins.value), probed: probed !== undefined };
        const chosen = providerFor(name, types, providers);
        if (chosen === undefined) {
          hint.rendition = { state: "none" };
        } else {
          const source = { path: item.path, name: file.name, size: file.size ?? 0, mtimeMs: file.mtimeMs };
          const edges = [bucket, ...RENDITION_BUCKETS.filter((edge) => edge !== bucket)];
          const keys = edges.map((edge) => ({ edge, key: renditionKey({ source, provider: chosen, edge }) }));
          const token = signRenditionToken(
            this.#deps.urlSigner,
            {
              p: item.path.toString(),
              u: identity.id,
              s: source.size,
              m: source.mtimeMs,
              g: chosen.pluginId,
              n: chosen.version,
              r: chosen.renditionId,
              e: bucket,
            },
            this.#deps.clock.now(),
          );
          hint.rendition = { state: "available", token, edge: bucket };
          const smallestEdge = RENDITION_BUCKETS[0];
          const smallest =
            item.facts === true && smallestEdge !== undefined
              ? { request: { source, provider: chosen, edge: smallestEdge }, provider: provider.value }
              : undefined;
          pending.push({ index: hints.length, keys, token, ...(smallest === undefined ? {} : { smallest }) });
        }
      }
      hints.push(hint);
    }
    const cached = await this.#deps.renditionCache.lookup(
      pending.flatMap((item) => item.keys.map(({ key }) => key)),
    );
    for (const { index, keys, token, smallest } of pending) {
      const hint = hints[index];
      const asked = keys[0] === undefined ? undefined : cached.get(keys[0].key);
      if (hint === undefined) continue;
      if (asked?.kind === "failed") {
        hints[index] = { ...hint, rendition: { state: "failed", edge: bucket } };
        continue;
      }
      const known = cachedFacts(keys.map(({ edge, key }) => ({ edge, entry: cached.get(key) })));
      const facts =
        smallest === undefined || known.placeholder !== undefined
          ? known
          : await this.#madeFacts(identity, smallest, known);
      hints[index] = {
        ...hint,
        rendition: { state: asked === undefined ? "available" : "ready", token, edge: bucket, ...facts },
      };
    }
    return ok(hints);
  }

  /**
   * The placeholder and pixel size of the file's smallest rendition, made now (shared with a
   * read of the same rendition in flight); what was known before when it cannot be made.
   */
  async #madeFacts(
    identity: UserIdentity,
    smallest: { readonly request: RenditionRequest; readonly provider: VfsProvider },
    known: CachedFacts,
  ): Promise<CachedFacts> {
    const made = await this.#deps.renditions.render(
      identity,
      smallest.request,
      smallest.provider,
      () => true,
    );
    if (!made.ok) return known;
    const entry = { kind: "ready" as const, bytes: made.value.bytes.length, ...made.value.info };
    return { ...cachedFacts([{ edge: smallest.request.edge, entry }]), ...dropUndefined(known) };
  }

  /**
   * The file type whose content rule matches the file's first bytes, `null` for none. Cached per
   * file revision (path, size, modification time), plugin set and kind of look.
   */
  async #probe(
    provider: VfsProvider,
    path: VfsPath,
    file: Entry,
    plugins: readonly PluginView[],
    look: { readonly fingerprint: string; readonly anyType: boolean },
  ): Promise<string | null> {
    const key = JSON.stringify([path.toString(), file.size, file.mtimeMs, look.fingerprint, look.anyType]);
    const known = this.#probes.get(key);
    if (known !== undefined) return known;
    const first = contentCandidates(file.name, plugins);
    const second = look.anyType ? wrongExtensionCandidates(file.name, plugins) : [];
    const head =
      first.length === 0 && second.length === 0 ? undefined : await readHead(provider, path, file.size);
    const found =
      head === undefined ? null : (probeContent(head, first) ?? probeContent(head, second) ?? null);
    this.#probes.set(key, found);
    if (this.#probes.size > PROBE_CACHE_SIZE) {
      const oldest = this.#probes.keys().next();
      if (oldest.done !== true) this.#probes.delete(oldest.value);
    }
    return found;
  }
}

/**
 * The first {@link CONTENT_PROBE_BYTES} of a file; `undefined` when it cannot be read. The range
 * ends at the file's size: providers fail a range past the end (a file that shrank while read).
 */
async function readHead(
  provider: VfsProvider,
  path: VfsPath,
  size: number | undefined,
): Promise<Uint8Array | undefined> {
  const end = Math.min(CONTENT_PROBE_BYTES, size ?? CONTENT_PROBE_BYTES);
  const opened = await provider.read(path, { start: 0, end });
  if (!opened.ok) return undefined;
  const head = new Uint8Array(CONTENT_PROBE_BYTES);
  let length = 0;
  try {
    for await (const chunk of opened.value) {
      const take = Math.min(chunk.length, CONTENT_PROBE_BYTES - length);
      head.set(chunk.subarray(0, take), length);
      length += take;
      if (length >= CONTENT_PROBE_BYTES) break;
    }
  } catch {
    return undefined;
  }
  return head.subarray(0, length);
}

/** The facts that are known, so they win over what a new rendition tells. */
function dropUndefined(facts: CachedFacts): CachedFacts {
  return {
    ...(facts.placeholder === undefined ? {} : { placeholder: facts.placeholder }),
    ...(facts.pixelSize === undefined ? {} : { pixelSize: facts.pixelSize }),
  };
}
