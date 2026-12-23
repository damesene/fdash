import {
  CONTENT_PROBE_BYTES,
  type DomainError,
  domainError,
  type Entry,
  err,
  ok,
  probeContent,
  type Result,
  renditionBucketFor,
  type UserIdentity,
  type VfsPath,
} from "@fdash-app/domain";
import type { PluginView } from "../plugins.ts";
import type { RenditionCache } from "../ports/rendition-cache.ts";
import type { UrlSigner } from "../ports/url-signer.ts";
import type { VfsProvider } from "../ports/vfs-provider.ts";
import {
  contentCandidates,
  fileTypesOf,
  pluginsFingerprint,
  providerFor,
  renditionProviders,
  wrongExtensionCandidates,
} from "../renditions/file-roles.ts";
import { renditionKey } from "../renditions/rendition-renderer.ts";
import { signRenditionToken } from "../renditions/rendition-token.ts";
import { type ReadDeps, readableProvider } from "./read-access.ts";

/** The most items one request asks about. */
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
}

export type RenditionHint =
  | {
      readonly state: "ready";
      readonly token: string;
      readonly edge: number;
      readonly placeholder?: { readonly format: string; readonly value: string };
    }
  | { readonly state: "available"; readonly token: string; readonly edge: number }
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
}

/**
 * Hints for the rows a list shows (ADR-0034): the content probe for files whose extension is
 * missing or ambiguous (at most the first 8 KiB, rules of the enabled plugins' file types,
 * evaluated by the core; answers cached by file identity and plugin set), and per file the
 * rendition's state at the size bucket for `edge`, its token and its cached placeholder. Never
 * runs plugin code and never makes a rendition: reading a token does. Each path is read-checked;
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
    const plugins = await this.#deps.plugins.list();
    if (!plugins.ok) return plugins;
    const providers = renditionProviders(plugins.value);
    const fingerprint = pluginsFingerprint(plugins.value);
    const bucket = renditionBucketFor(edge);
    const hints: FileHint[] = [];
    const pending: { readonly index: number; readonly key: string; readonly token: string }[] = [];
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
          const key = renditionKey({ source, provider: chosen, edge: bucket });
          const token = signRenditionToken(this.#deps.urlSigner, {
            p: item.path.toString(),
            u: identity.id,
            s: source.size,
            m: source.mtimeMs,
            g: chosen.pluginId,
            n: chosen.version,
            r: chosen.renditionId,
            e: bucket,
          });
          hint.rendition = { state: "available", token, edge: bucket };
          pending.push({ index: hints.length, key, token });
        }
      }
      hints.push(hint);
    }
    const cached = await this.#deps.renditionCache.lookup(pending.map((item) => item.key));
    for (const { index, key, token } of pending) {
      const entry = cached.get(key);
      const hint = hints[index];
      if (entry === undefined || hint === undefined) continue;
      hints[index] = {
        ...hint,
        rendition:
          entry.kind === "failed"
            ? { state: "failed", edge: bucket }
            : {
                state: "ready",
                token,
                edge: bucket,
                ...(entry.placeholder === undefined ? {} : { placeholder: entry.placeholder }),
              },
      };
    }
    return ok(hints);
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
