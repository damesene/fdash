import type { SettingsSet } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import { createHttpCoreClient } from "../http-core-client.ts";
import { HttpRouteTransport } from "../http-route-transport.ts";
import { randomUuid } from "../random-uuid.ts";
import { BrowserEventStream } from "../ws-event-stream.ts";
import { CHANNEL_MESSAGE, type DesktopBridge } from "./desktop-bridge.ts";
import { DesktopChannel, portLike } from "./desktop-channel.ts";
import { portEventSocket } from "./port-event-socket.ts";
import { PortRouteTransport } from "./port-route-transport.ts";

/**
 * `CoreClient` in the desktop app (ADR-0006): the page is served from the `fdash:` scheme, so the
 * URLs the client makes (file content, capability URLs, renditions, plugin pages, downloads) are
 * the page's own origin, served by the core through the scheme; JSON routes and events go over
 * the channel the preload hands over (`DesktopChannel`), never over localhost HTTP.
 */
export function desktopCoreClient(bridge: DesktopBridge, device: () => SettingsSet | undefined): CoreClient {
  const channel = new DesktopChannel();
  window.addEventListener("message", (event) => {
    // Only the preload's own message (posted on this window, from this origin) carries the port.
    if (event.source !== window || event.origin !== window.location.origin) return;
    const port = event.ports[0];
    if (event.data === CHANNEL_MESSAGE && port !== undefined) channel.attach(portLike(port));
  });
  bridge.requestChannel();
  const bytes = new HttpRouteTransport({ baseUrl: "", fetch: (input, init) => fetch(input, init), device });
  let connections = 0;
  const events = new BrowserEventStream({
    url: "desktop:events",
    createSocket: () => {
      connections += 1;
      return portEventSocket(channel, `${randomUuid()}-${connections}`);
    },
  });
  return createHttpCoreClient({
    baseUrl: "",
    transport: new PortRouteTransport(channel, bytes, device),
    events,
  });
}
