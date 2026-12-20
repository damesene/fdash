import type { ErrorCode, RouteBody, RouteResponse, routes } from "@fdash/contracts";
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
      readonly details?: Readonly<Record<string, unknown>>;
    }
  | { readonly kind: "network"; readonly message: string }
  | { readonly kind: "protocol"; readonly message: string };

export type ClientResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: CoreClientError };

/**
 * The only way the web UI talks to the core (brief 14). The browser implementation uses HTTP and a
 * WebSocket; a desktop shell can implement it over IPC. Every method validates the response against
 * its contract and never throws for expected failures.
 *
 * Grows milestone by milestone: listing and plans in M1, jobs in M3.
 */
export interface CoreClient {
  /**
   * Called with the versions from every response (HTTP headers, WebSocket `welcome`); the app
   * decides with `checkServerVersions` whether to reload.
   */
  onServerVersions(listener: (versions: ServerVersions) => void): void;
  health(): Promise<ClientResult<RouteResponse<typeof routes.health>>>;
  me(): Promise<ClientResult<RouteResponse<typeof routes.me>>>;
  listRoots(): Promise<ClientResult<RouteResponse<typeof routes.listRoots>>>;
  /** The root a path is in (`path` in text form, `VfsPath.toString` on the server). */
  getRoot(path: string): Promise<ClientResult<RouteResponse<typeof routes.getRoot>>>;
  /** One page of a directory listing; pass the previous page's `cursor` while `complete` is false. */
  listDirectory(
    path: string,
    options?: { readonly showHidden?: boolean; readonly cursor?: string },
  ): Promise<ClientResult<RouteResponse<typeof routes.listDirectory>>>;
  stat(path: string): Promise<ClientResult<RouteResponse<typeof routes.stat>>>;
  /** The caller's settings with their revision. */
  getSettings(): Promise<ClientResult<RouteResponse<typeof routes.getSettings>>>;
  /**
   * Changes some settings, based on the revision last read (`If-Match`). A change made elsewhere
   * meanwhile fails with `CONFLICT` (`details.currentRevision`): reload, reapply, send again.
   */
  updateSettings(
    patch: RouteBody<typeof routes.updateSettings>,
    baseRevision: number,
  ): Promise<ClientResult<RouteResponse<typeof routes.updateSettings>>>;
  /** URL that downloads a file (or shows it inline in a viewer); the browser streams it. */
  contentUrl(path: string, disposition: "inline" | "attachment"): string;
}
