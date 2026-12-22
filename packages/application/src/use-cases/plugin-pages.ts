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
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { Clock } from "../ports/clock.ts";
import type { PluginAsset, PluginAssetReader } from "../ports/plugin-asset-reader.ts";
import type { UrlSigner } from "../ports/url-signer.ts";
import type { PluginAdmin } from "./plugins.ts";
import { type ReadDeps, readableProvider } from "./read-access.ts";
import { type ContentRange, type FileContent, ReadContent } from "./read-content.ts";

/** How long a capability URL for file content stays valid (brief 8.7: at most 3600 s; C-33). */
export const FILE_URL_SECONDS = 3600;

/** Dependencies of the plugin page use cases (brief 8.7, M5 L5). */
export interface PluginPageDeps extends ReadDeps {
  readonly plugins: PluginAdmin;
  readonly access: AccessPolicy;
  readonly clock: Clock;
  readonly pluginAssets: PluginAssetReader;
  readonly urlSigner: UrlSigner;
}

/**
 * A file of an enabled plugin's pages (brief 8.7, 14.1 item 6), for `CoreClient.pluginAssetUrl`:
 * only the plugin's current version, only below the folder of one of its pages or `assets/`, so
 * its server code and manifest are never served. `NOT_FOUND` for anything else.
 */
export class ReadPluginAsset {
  readonly #deps: PluginPageDeps;

  constructor(deps: PluginPageDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    pluginId: string,
    version: string,
    file: string,
  ): Promise<Result<PluginAsset, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "read", { kind: "plugin", pluginId });
    if (!allowed.ok) return allowed;
    const pages = await this.#deps.plugins.pages(pluginId);
    const missing = err(domainError("NOT_FOUND", "No such plugin file", { pluginId, file }));
    if (!pages.ok || pages.value.version !== version) return missing;
    const segments = file.split("/");
    if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) return missing;
    const inFolder = pages.value.folders.some(
      (folder) =>
        folder.length < segments.length && folder.every((segment, index) => segments[index] === segment),
    );
    if (!inFolder) return missing;
    return this.#deps.pluginAssets.read(pages.value.location, segments);
  }
}

/** A file URL for a plugin page: the token the client turns into a URL, and how long it lasts. */
export interface FileUrlGrant {
  readonly token: string;
  readonly expiresInSeconds: number;
}

/** What a capability token carries; `v` is the format, so a change refuses old tokens. */
interface CapabilityPayload {
  readonly v: 1;
  /** The file, in text form. */
  readonly p: string;
  /** The user it reads as. */
  readonly u: string;
  /** The plugin it was given to. */
  readonly g: string;
  /** Expiry, milliseconds since the Unix epoch. */
  readonly e: number;
}

/**
 * A capability for reading one file (brief 8.7 `file.url`, C-33): only for an enabled plugin whose
 * manifest grants `permissions.fs: "read"`, only for a file the caller may read. The token is
 * signed (`UrlSigner`) and expires after {@link FILE_URL_SECONDS}; nothing is stored.
 */
export class CreateFileUrl {
  readonly #deps: PluginPageDeps;

  constructor(deps: PluginPageDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    pluginId: string,
    path: VfsPath,
  ): Promise<Result<FileUrlGrant, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "read", { kind: "plugin", pluginId });
    if (!allowed.ok) return allowed;
    const pages = await this.#deps.plugins.pages(pluginId);
    if (!pages.ok) return pages;
    if (!pages.value.readsFiles) {
      return err(domainError("PERMISSION_DENIED", `Plugin '${pluginId}' may not read files`, { pluginId }));
    }
    const provider = await readableProvider(this.#deps, identity, path);
    if (!provider.ok) return provider;
    const entry = await provider.value.stat(path);
    if (!entry.ok) return entry;
    if (entry.value.kind !== "file" && entry.value.kind !== "symlink") {
      return err(domainError("VALIDATION_ERROR", "Not a file", { path: path.toString() }));
    }
    const payload: CapabilityPayload = {
      v: 1,
      p: path.toString(),
      u: identity.id,
      g: pluginId,
      e: this.#deps.clock.now() + FILE_URL_SECONDS * 1000,
    };
    return ok({
      token: this.#deps.urlSigner.sign(JSON.stringify(payload)),
      expiresInSeconds: FILE_URL_SECONDS,
    });
  }
}

/**
 * File content by capability (C-33): the token names the file, the user and the plugin. Refused
 * with `PERMISSION_DENIED` when the token is not ours, expired, or its plugin is no longer enabled
 * or may no longer read files; then read as that user (`ReadContent`, access checked again).
 */
export class ReadContentByCapability {
  readonly #deps: PluginPageDeps;
  readonly #read: ReadContent;

  constructor(deps: PluginPageDeps) {
    this.#deps = deps;
    this.#read = new ReadContent(deps);
  }

  async execute(
    token: string,
    range?: (size: number) => Result<ContentRange | undefined, DomainError>,
  ): Promise<Result<FileContent, DomainError>> {
    const payload = readPayload(this.#deps.urlSigner.verify(token));
    const denied = err(domainError("PERMISSION_DENIED", "This file link is not valid (any more)"));
    if (payload === undefined || payload.e <= this.#deps.clock.now()) return denied;
    const pages = await this.#deps.plugins.pages(payload.g);
    if (!pages.ok || !pages.value.readsFiles) return denied;
    const path = VfsPath.parseText(payload.p);
    if (!path.ok) return denied;
    const identity: UserIdentity = { id: payload.u as UserId, displayName: payload.u };
    return this.#read.execute(identity, path.value, range);
  }
}

function readPayload(text: string | undefined): CapabilityPayload | undefined {
  if (text === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { v, p, u, g, e } = value as Record<string, unknown>;
  return v === 1 &&
    typeof p === "string" &&
    typeof u === "string" &&
    typeof g === "string" &&
    typeof e === "number"
    ? { v, p, u, g, e }
    : undefined;
}
