import {
  type DomainError,
  domainError,
  err,
  ok,
  type Result,
  type UserId,
  type UserIdentity,
  VfsPath,
} from "@fdash-app/domain";
import type { PluginView } from "../plugins.ts";
import type { Clock } from "../ports/clock.ts";
import type { RenditionCache, RenditionInfo } from "../ports/rendition-cache.ts";
import type { UrlSigner } from "../ports/url-signer.ts";
import type { ByteSource } from "../ports/vfs-provider.ts";
import {
  type RenditionRenderer,
  type RenditionRequest,
  renditionKey,
} from "../renditions/rendition-renderer.ts";
import { readRenditionToken } from "../renditions/rendition-token.ts";
import { type ReadDeps, readableProvider } from "./read-access.ts";

/** A rendition to send: what it is, its bytes and how long a browser may keep it. */
export interface RenditionContent {
  readonly info: RenditionInfo;
  readonly bytes: ByteSource;
  /** Seconds until the token expires: the browser keeps the image under its URL that long. */
  readonly maxAgeSeconds: number;
}

export interface ReadRenditionDeps extends ReadDeps {
  readonly plugins: { get(id: string): Promise<Result<PluginView, DomainError>> };
  readonly renditionCache: RenditionCache;
  readonly renditions: RenditionRenderer;
  readonly urlSigner: UrlSigner;
  readonly clock: Clock;
}

/**
 * The rendition a hint's token names (ADR-0034): read as the token's user (access checked again),
 * only while the token has not expired (at most a day, `PERMISSION_DENIED` after), the file has
 * the size and modification time the token was made for and the plugin is still enabled in the
 * same version; from the cache, or made now by the plugin (one at a time per
 * plugin, dropped when `wanted()` turns false before its turn). A remembered failure answers
 * `UNSUPPORTED` without asking the plugin again.
 */
export class ReadRendition {
  readonly #deps: ReadRenditionDeps;

  constructor(deps: ReadRenditionDeps) {
    this.#deps = deps;
  }

  async execute(
    token: string,
    wanted: () => boolean = () => true,
  ): Promise<Result<RenditionContent, DomainError>> {
    const now = this.#deps.clock.now();
    const payload = readRenditionToken(this.#deps.urlSigner, token, now);
    const gone = err(domainError("NOT_FOUND", "This rendition link is not valid (any more)"));
    if (payload === undefined)
      return err(domainError("PERMISSION_DENIED", "This rendition link is not valid (any more)"));
    const maxAgeSeconds = Math.max(0, Math.floor((payload.x - now) / 1000));
    const path = VfsPath.parseText(payload.p);
    if (!path.ok) return gone;
    const identity: UserIdentity = { id: payload.u as UserId, displayName: payload.u };
    const provider = await readableProvider(this.#deps, identity, path.value);
    if (!provider.ok) return provider;
    const entry = await provider.value.stat(path.value);
    if (!entry.ok) return entry;
    const plugin = await this.#deps.plugins.get(payload.g);
    if (
      entry.value.kind !== "file" ||
      (entry.value.size ?? 0) !== payload.s ||
      entry.value.mtimeMs !== payload.m ||
      !plugin.ok ||
      plugin.value.status !== "enabled" ||
      plugin.value.version !== payload.n
    ) {
      return gone;
    }
    const request: RenditionRequest = {
      source: { path: path.value, name: entry.value.name, size: payload.s, mtimeMs: payload.m },
      provider: {
        pluginId: payload.g,
        version: payload.n,
        renditionId: payload.r,
        fileTypes: [],
        extensions: [],
      },
      edge: payload.e,
    };
    const key = renditionKey(request);
    const known = (await this.#deps.renditionCache.lookup([key])).get(key);
    if (known?.kind === "failed") {
      return err(
        domainError("UNSUPPORTED", "fdash could not make a smaller image of this file", {
          reason: known.reason,
        }),
      );
    }
    if (known?.kind === "ready") {
      const cached = await this.#deps.renditionCache.read(key);
      if (cached.ok) return ok({ ...cached.value, maxAgeSeconds });
    }
    const made = await this.#deps.renditions.render(identity, request, provider.value, wanted);
    if (!made.ok) return made;
    const { info, bytes } = made.value;
    return ok({ info, bytes: once(bytes), maxAgeSeconds });
  }
}

async function* once(bytes: Uint8Array): ByteSource {
  yield bytes;
}
