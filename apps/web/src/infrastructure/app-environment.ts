import { type CoreClient, deviceKind, type Platform, settingsSetOf } from "@fdash-app/web-core";
import { browserPlatform } from "./browser-platform.ts";
import { desktopBridge } from "./desktop/desktop-bridge.ts";
import { desktopCoreClient } from "./desktop/desktop-core-client.ts";
import { desktopPlatform } from "./desktop/desktop-platform.ts";
import { createHttpCoreClient } from "./http-core-client.ts";
import { registerServiceWorker } from "./service-worker-registration.ts";
import { BrowserEventStream, eventsUrl } from "./ws-event-stream.ts";

/** The core client and the platform services of the environment the page runs in. */
export interface AppEnvironment {
  readonly client: CoreClient;
  readonly platform: Platform;
}

/**
 * Chosen once at startup, the only place that knows the environments (brief 14): in a browser the
 * core is the page's own origin over HTTP and a WebSocket, and the service worker serves the app
 * offline and takes shared files; in the desktop app (its preload exposes the desktop bridge) the
 * core is reached over IPC and the `fdash:` scheme, and there is no service worker (the scheme
 * counts as secure, but the desktop app has nothing to cache and no share target).
 */
export function appEnvironment(): AppEnvironment {
  const device = () => settingsSetOf(deviceKind(browserPlatform.deviceScreen()));
  const bridge = desktopBridge();
  if (bridge !== undefined) {
    return { client: desktopCoreClient(bridge, device), platform: desktopPlatform(bridge) };
  }
  registerServiceWorker();
  /** Where the core's API lives: the page's own origin (HTTP and WebSocket alike). */
  const baseUrl = "";
  const events = new BrowserEventStream({ url: eventsUrl(window.location.href, baseUrl) });
  return { client: createHttpCoreClient({ baseUrl, events, device }), platform: browserPlatform };
}
