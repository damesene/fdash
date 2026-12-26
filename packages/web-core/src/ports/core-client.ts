import type {
  ErrorCode,
  JsonRouteName,
  ListingItem,
  RouteContract,
  RouteRequest,
  RouteResponse,
  Routes,
  routes,
  VfsPathDto,
  WsServerMessage,
} from "@fdash-app/contracts";
import type { ServerVersions } from "../sync/version-check.ts";

/**
 * Why a core call failed, as the UI needs to distinguish it:
 * - `api`: the core answered with an error envelope (a validated `ErrorCode`);
 * - `network`: the core could not be reached (offline, proxy down, timeout);
 * - `protocol`: the core answered something that does not match the contract (a bug or a version skew).
 */
export type CoreClientError =
  | {
      readonly kind: "api";
      readonly code: ErrorCode;
      readonly message: string;
      /** Structured details, e.g. `currentRevision` of a `CONFLICT`. */
      readonly details?: Readonly<Record<string, unknown>> | undefined;
    }
  | { readonly kind: "network"; readonly message: string }
  | { readonly kind: "protocol"; readonly message: string };

/**
 * Lets a caller give up on a request (a dialog closed while it waits). The browser's `AbortSignal`
 * fits; web-core declares only what it uses, so it stays free of DOM types.
 */
export interface CallSignal {
  readonly aborted: boolean;
  addEventListener(type: "abort", listener: () => void): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

/**
 * Options of a call a user can give up on. Aborting ends the wait at once with a `network` error
 * and the client does not send the request again; whether the core already acted on it is
 * unknown (a submitted job may still run and is listed with the user's jobs).
 */
export interface CallOptions {
  readonly signal?: CallSignal;
  /** The page goes away now: the request goes on without it, as far as the environment can do that. */
  readonly outlivesPage?: boolean;
}

export type ClientResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: CoreClientError };

/**
 * Routes whose client method is written by hand because it does more than call the route: the
 * plugin file route answers a token the client turns into a URL. Every other JSON route is a
 * derived method ({@link RouteCalls}).
 */
export const HAND_WRITTEN_ROUTES = ["pluginFileUrl", "pluginTextUrl"] as const;

/** A JSON route the client calls by its name with its request (B7). */
export type CallableRouteName = Exclude<JsonRouteName, (typeof HAND_WRITTEN_ROUTES)[number]>;

/**
 * The client method of a route: its request (`RouteRequest`, optional when every part is) and
 * whether the user can give up on it; answers the validated response.
 */
export type RouteCall<C extends RouteContract> =
  Record<string, never> extends RouteRequest<C>
    ? (request?: RouteRequest<C>, options?: CallOptions) => Promise<ClientResult<RouteResponse<C>>>
    : (request: RouteRequest<C>, options?: CallOptions) => Promise<ClientResult<RouteResponse<C>>>;

/**
 * One method per JSON route of the contracts' `routes` table, named like the route and derived
 * from it (m6-change-amplification B7): a new route needs no hand-written client method. Mutating
 * calls carry an idempotency key, so a retry after a lost response never runs twice (ADR-0017);
 * a revision is sent as `If-Match` (ADR-0019).
 */
export type RouteCalls = { [N in CallableRouteName]: RouteCall<Routes[N]> };

/**
 * The only way the web UI talks to the core (brief 14). The browser implementation uses HTTP and a
 * WebSocket; the desktop app the same client over a message port. Every method validates the
 * response against its contract and never throws for expected failures. Besides the derived route
 * calls it holds what is not a JSON call: URLs the browser loads itself, raw uploads, listings in parts, live events.
 */
export interface CoreClient extends RouteCalls {
  /**
   * Called with the versions from every response (HTTP headers, WebSocket `welcome`); the app
   * decides with `checkServerVersions` whether to reload.
   */
  onServerVersions(listener: (versions: ServerVersions) => void): void;
  /** The locations inside mounts the tabs show (`mounts.inUse`), sent again after a reconnect. */
  reportMountsInUse(paths: readonly VfsPathDto[]): void;
  /**
   * Lists a whole folder in parts (ADR-0057): `onItem` gets every line of the answer as it comes. It is complete only
   * after `end` or `same`; an answer that was cut off has neither.
   */
  readListing(
    query: RouteRequest<Routes["listDirectoryParts"]>["query"],
    onItem: (item: ListingItem) => void,
    options?: CallOptions,
  ): Promise<ClientResult<null>>;
  /** URL that downloads a file (or shows it inline in a viewer); the browser streams it. */
  contentUrl(path: string, disposition: "inline" | "attachment"): string;
  /**
   * The URL of a rendition a hint's token names (immutable: it changes with the file); absolute,
   * as viewer pages read it too (ADR-0034, viewer use).
   */
  renditionUrl(token: string): string;
  /**
   * The URL of a file of a plugin's pages (brief 8.7, 14.1 item 6), for a sandboxed iframe: over
   * HTTP `/api/v1/plugins/<id>/<version>/assets/<file>`, in a desktop shell a custom protocol.
   * Plugin pages never build URLs to the core themselves.
   */
  pluginAssetUrl(pluginId: string, version: string, file: string): string;
  /**
   * A capability URL for reading one file, for a plugin page (`file.url`, C-33): absolute, valid
   * for `expiresInSeconds`, readable without cookies. `PERMISSION_DENIED` when the plugin may not
   * read files.
   */
  pluginFileUrl(
    pluginId: string,
    path: string,
  ): Promise<ClientResult<{ readonly url: string; readonly expiresInSeconds: number }>>;
  /**
   * An absolute URL from which the plugin SDK makes the addresses of `textLines` and `textMatches` for the file at
   * `path` (ADR-0051), with the rules of {@link pluginFileUrl}.
   */
  pluginTextUrl(
    pluginId: string,
    path: string,
  ): Promise<ClientResult<{ readonly url: string; readonly expiresInSeconds: number }>>;
  /**
   * Uploads a plugin package and checks it (brief 8.4, 11.11; API 4.2.0); `confirmPluginInstall`
   * confirms what it answers.
   */
  installPlugin(
    file: UploadFile,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.installPlugin>>>;
  /** URL of a download job's file; fetching it starts the job, closing it cancels the job. */
  downloadJobUrl(id: string): string;
  /**
   * Streams file `index` of upload job `id` (in the order given when it was created); the file
   * comes from `Platform.pickFiles`, a drop or a share. Answers the job after the file.
   */
  sendUploadFile(
    id: string,
    index: number,
    file: UploadFile,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.sendUploadFile>>>;
  /**
   * Live events of the core (WebSocket in the browser). The client keeps the connection, numbers
   * and resumes it; a listener gets events in order, `resync` whenever state must be reloaded over
   * HTTP (a reconnect, a gap, a restarted server) and the connection state. Returns a function that
   * stops listening; the connection closes with the last listener.
   */
  subscribe(listener: (signal: CoreSignal) => void): () => void;
}

/** A file chosen by the user, as the environment gives it (a browser `File`); opaque to web-core. */
export interface UploadFile {
  readonly name: string;
  readonly size: number;
}

export type CoreSignal =
  | { readonly type: "event"; readonly message: WsServerMessage }
  | { readonly type: "resync" }
  | { readonly type: "connection"; readonly connected: boolean };
