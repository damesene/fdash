import { AppToDetachedSchema, DetachedToAppSchema } from "@fdash-app/contracts";
import type { OpenedWindow, WindowHost, WindowOwnerLink } from "@fdash-app/web-core";
import { lastWindowSize, rememberWindowSize } from "./window-size.ts";

/** All windows of fdash in this browser profile hear it. */
const CHANNEL = "fdash.windows";
/** The page of a window with one tab; its id is the fragment. */
const WINDOW_PAGE = "/window.html";
/** How often the app's window looks whether a window is still there: no event tells it. */
const CLOSED_POLL_MS = 500;

/** `WindowHost` with pop-up windows of the browser, and in the desktop app with those Electron makes of them. */
export function browserWindowHost(): WindowHost {
  const channel = new BroadcastChannel(CHANNEL);
  return {
    open(windowId) {
      const { width, height } = lastWindowSize();
      const url = `${WINDOW_PAGE}#${encodeURIComponent(windowId)}`;
      const opened = window.open(url, windowId, `popup,width=${width},height=${height}`);
      return opened === null ? undefined : openedWindow(opened);
    },
    post: (message) => channel.postMessage(message),
    onMessage: (listener) =>
      onData(channel, (data) => {
        const message = DetachedToAppSchema.safeParse(data);
        if (message.success) listener(message.data);
      }),
    onLeave(listener) {
      window.addEventListener("pagehide", listener);
      return () => window.removeEventListener("pagehide", listener);
    },
  };
}

function openedWindow(opened: Window): OpenedWindow {
  let timer: number | undefined;
  return {
    onClosed(listener) {
      timer = window.setInterval(() => {
        if (!opened.closed) return;
        window.clearInterval(timer);
        listener();
      }, CLOSED_POLL_MS);
    },
    isClosed: () => opened.closed,
    close() {
      window.clearInterval(timer);
      opened.close();
    },
  };
}

/** `WindowOwnerLink` of the page `window.html`; `undefined` without an id, as when opened by hand. */
export function browserWindowOwnerLink(): WindowOwnerLink | undefined {
  const windowId = fragment();
  if (windowId === "") return undefined;
  const channel = new BroadcastChannel(CHANNEL);
  window.addEventListener("pagehide", () =>
    rememberWindowSize({ width: window.innerWidth, height: window.innerHeight }),
  );
  return {
    windowId,
    post: (message) => channel.postMessage(message),
    onMessage: (listener) =>
      onData(channel, (data) => {
        const message = AppToDetachedSchema.safeParse(data);
        if (message.success && message.data.windowId === windowId) listener(message.data);
      }),
    close: () => window.close(),
  };
}

function fragment(): string {
  try {
    return decodeURIComponent(window.location.hash.slice(1));
  } catch {
    return "";
  }
}

function onData(channel: BroadcastChannel, listener: (data: unknown) => void): () => void {
  const handle = (event: MessageEvent<unknown>) => listener(event.data);
  channel.addEventListener("message", handle);
  return () => channel.removeEventListener("message", handle);
}
