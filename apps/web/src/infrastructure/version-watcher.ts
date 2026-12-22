import { API_VERSION } from "@fdash-app/contracts";
import { type CoreClient, checkServerVersions, type ServerVersions } from "@fdash-app/web-core";

/** Build this bundle was made from (`FDASH_VERSION` at build time, `dev` otherwise). */
export const CLIENT_BUILD: string = import.meta.env.VITE_FDASH_BUILD ?? "dev";

export interface VersionWatcherOptions {
  readonly reload: () => void;
  /** Remembers per session which server build already caused a reload (no reload loops). */
  readonly storage: Pick<Storage, "getItem" | "setItem">;
  /** A newer build with a compatible API is running; the UI offers a reload (from M2). */
  readonly onReloadSuggested: (server: ServerVersions) => void;
}

/**
 * Reacts to the versions a server reports (C3): an incompatible API major version reloads the page
 * at once, at most once per server build and session, so a stale cache cannot cause a loop; a new
 * build with a compatible API is only reported. The service worker (M4) must never keep serving an
 * old `index.html` after such a reload: it serves the app shell network first.
 */
export function watchServerVersions(client: CoreClient, options: VersionWatcherOptions): void {
  const mine: ServerVersions = { apiVersion: API_VERSION, build: CLIENT_BUILD };
  let suggested = false;
  client.onServerVersions((server) => {
    const verdict = checkServerVersions(mine, server);
    if (verdict === "reloadRequired") {
      const key = `fdash.reloadedFor.${server.build}`;
      if (options.storage.getItem(key) === null) {
        options.storage.setItem(key, "1");
        options.reload();
      }
      return;
    }
    if (verdict === "reloadSuggested" && !suggested) {
      suggested = true;
      options.onReloadSuggested(server);
    }
  });
}
