/** Where the service worker is served; its scope is the whole app (`/`). */
const SERVICE_WORKER_URL = "/sw.js";

/**
 * Registers the service worker (brief 11.9) once the page has loaded, so it never competes with
 * the app's own start. Only a production build in a secure context registers; when registration
 * is unavailable or fails, the app works as before, just without offline start and sharing.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !window.isSecureContext || !("serviceWorker" in navigator)) return;
  const register = () => {
    // `updateViaCache: "none"`: the browser checks the worker script past its HTTP cache.
    navigator.serviceWorker
      .register(SERVICE_WORKER_URL, { scope: "/", updateViaCache: "none" })
      .catch(() => undefined);
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
