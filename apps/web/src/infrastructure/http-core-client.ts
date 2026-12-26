import {
  API_PREFIX,
  encodeQuery,
  routes,
  type SettingsSet,
  TEXT_ROUTES_PATH,
  type VfsPathDto,
} from "@fdash-app/contracts";
import type { CallOptions, CoreClient, CoreSignal, ServerVersions } from "@fdash-app/web-core";
import { type FetchFunction, HttpRouteTransport } from "./http-route-transport.ts";
import { randomUuid } from "./random-uuid.ts";
import { RouteCaller } from "./route-caller.ts";
import { routeCalls } from "./route-calls.ts";
import type { RouteTransport } from "./route-transport.ts";

/** Where live events come from; `BrowserEventStream` in the browser. */
export interface EventStream {
  subscribe(listener: (signal: CoreSignal) => void): () => void;
  onVersions(listener: (versions: ServerVersions) => void): void;
  /** Sends `mounts.inUse` now and after every reconnect. */
  reportMountsInUse(paths: readonly VfsPathDto[]): void;
}

export interface HttpCoreClientOptions {
  /** Where the API lives; URLs handed to the UI (content, plugin pages) are made from it. */
  readonly baseUrl?: string;
  readonly fetch?: FetchFunction;
  /** How JSON routes reach the core; HTTP at `baseUrl` with `fetch` by default (the desktop app: IPC). */
  readonly transport?: RouteTransport;
  readonly events?: EventStream;
  /** The set of settings that holds on this device now, sent with every HTTP call (ADR-0053); none is Everywhere. */
  readonly device?: () => SettingsSet | undefined;
  /** A fresh idempotency key (ADR-0017); {@link randomUuid} by default. */
  readonly newKey?: () => string;
  /**
   * The page's address, against which URLs handed to plugin pages are made absolute (a sandboxed
   * page resolves relative URLs against its own); `location.href` by default.
   */
  readonly pageUrl?: string;
}

/**
 * `CoreClient` over the contracts: HTTP and a WebSocket in the browser; in the desktop app the same
 * client with an IPC route transport and event stream (`desktop/desktop-core-client.ts`), its URLs
 * served by the `fdash:` scheme. Every JSON route is a call derived from the `routes` table
 * (`routeCalls`, B7) through a {@link RouteCaller}, which validates the response against the same
 * contract the server uses; written here are only what is not a JSON call (URLs, raw uploads, listings in parts,
 * events) and the hand-written `pluginFileUrl` and `pluginTextUrl`.
 */
export function createHttpCoreClient(options: HttpCoreClientOptions = {}): CoreClient {
  const versionListeners: ((versions: ServerVersions) => void)[] = [];
  const onVersions = (versions: ServerVersions) => {
    for (const listener of versionListeners) listener(versions);
  };
  const baseUrl = options.baseUrl ?? "";
  const pageUrl = options.pageUrl ?? globalThis.location?.href;
  const caller = new RouteCaller({
    transport:
      options.transport ??
      new HttpRouteTransport({
        baseUrl,
        fetch: options.fetch ?? ((input, init) => fetch(input, init)),
        device: options.device,
      }),
    newKey: options.newKey ?? (() => randomUuid()),
    onVersions,
  });
  const events = options.events;
  events?.onVersions(onVersions);
  /** A URL to the API made absolute against the page: a sandboxed page reads it too. */
  const absolute = (relative: string) => (pageUrl === undefined ? relative : new URL(relative, pageUrl).href);
  /** The URL of a token that the core gives a plugin for one file: `target` takes it. */
  const capabilityUrl = async (
    route: typeof routes.pluginFileUrl | typeof routes.pluginTextUrl,
    target: string,
    pluginId: string,
    path: string,
  ) => {
    const granted = await caller.call(route, { params: { id: pluginId }, query: { path } });
    if (!granted.ok) return granted;
    const { token, expiresInSeconds } = granted.value;
    const url = absolute(`${baseUrl}${API_PREFIX}${target}${encodeQuery({ token })}`);
    return { ok: true as const, value: { url, expiresInSeconds } };
  };
  const notABrowserFile = {
    ok: false as const,
    error: { kind: "protocol" as const, message: "Not a browser file" },
  };

  return {
    ...routeCalls(caller),
    onServerVersions: (listener) => {
      versionListeners.push(listener);
    },
    subscribe: (listener) => events?.subscribe(listener) ?? (() => undefined),
    reportMountsInUse: (paths) => events?.reportMountsInUse(paths),
    readListing: (query, onItem, { signal } = {}) =>
      caller.read(routes.listDirectoryParts, { query, signal }, onItem),
    contentUrl: (path, disposition) =>
      `${baseUrl}${API_PREFIX}${routes.content.path}${encodeQuery({ path, disposition })}`,
    // Absolute like `pluginFileUrl`: a viewer page (an opaque origin) reads it too (ADR-0034).
    renditionUrl: (token) =>
      absolute(`${baseUrl}${API_PREFIX}${routes.renditionContent.path}${encodeQuery({ token })}`),
    pluginAssetUrl: (pluginId, version, file) => {
      const parts = [pluginId, version].map(encodeURIComponent).join("/");
      const encodedFile = file.split("/").map(encodeURIComponent).join("/");
      return `${baseUrl}${API_PREFIX}/plugins/${parts}/assets/${encodedFile}`;
    },
    pluginFileUrl: (pluginId, path) =>
      capabilityUrl(routes.pluginFileUrl, routes.capabilityContent.path, pluginId, path),
    pluginTextUrl: (pluginId, path) => capabilityUrl(routes.pluginTextUrl, TEXT_ROUTES_PATH, pluginId, path),
    installPlugin: async (file, callOptions: CallOptions = {}) =>
      file instanceof Blob
        ? caller.call(routes.installPlugin, {
            query: { name: file.name },
            raw: file,
            signal: callOptions.signal,
          })
        : notABrowserFile,
    downloadJobUrl: (id) => `${baseUrl}${API_PREFIX}/jobs/${encodeURIComponent(id)}/download`,
    sendUploadFile: async (id, index, file, callOptions: CallOptions = {}) =>
      file instanceof Blob
        ? caller.call(routes.sendUploadFile, {
            params: { id, index: String(index) },
            raw: file,
            signal: callOptions.signal,
          })
        : notABrowserFile,
  };
}
