import type { SocketLike } from "../ws-event-stream.ts";
import type { DesktopChannel } from "./desktop-channel.ts";

/**
 * One event connection over the desktop app's channel, shaped like the browser's WebSocket so the
 * browser's `BrowserEventStream` drives it unchanged (hello, resync, reconnect with backoff): the
 * core serves the same event protocol (`EventSession`) as `WS /api/v1/events`.
 */
export function portEventSocket(channel: DesktopChannel, id: string): SocketLike {
  let open = false;
  const socket: SocketLike = {
    onopen: null,
    onmessage: null,
    onclose: null,
    send: (data) => {
      if (open) channel.sendEvent(id, data);
    },
    close: () => {
      if (!open) return;
      open = false;
      channel.closeEvents(id);
      socket.onclose?.();
    },
  };
  open = channel.openEvents(id, {
    message: (text) => socket.onmessage?.({ data: text }),
    closed: () => {
      if (!open) return;
      open = false;
      socket.onclose?.();
    },
  });
  // Like a WebSocket, the socket reports its state after the caller attached its handlers.
  queueMicrotask(() => (open ? socket.onopen?.() : socket.onclose?.()));
  return socket;
}
