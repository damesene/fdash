import { CLIENT_BUILD } from "./version-watcher.ts";

/**
 * When a code-split chunk of this build no longer exists on the server (a new build was deployed),
 * Vite reports `vite:preloadError`; the page reloads once per build and session to get the new
 * build instead of failing obscurely (G40). The server answers such requests with 404.
 */
export function reloadOnMissingChunks(storage: Pick<Storage, "getItem" | "setItem">): void {
  window.addEventListener("vite:preloadError", (event) => {
    const key = `fdash.chunkReload.${CLIENT_BUILD}`;
    if (storage.getItem(key) !== null) return;
    storage.setItem(key, "1");
    event.preventDefault();
    window.location.reload();
  });
}
