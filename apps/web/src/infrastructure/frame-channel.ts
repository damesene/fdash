import type { FrameConnection } from "@fdash-app/web-core";
import { frameToken } from "./frame-token.ts";

/**
 * The browser side of a plugin page's messages (brief 8.7): `postMessage` to and from one
 * sandboxed iframe. A message counts only when `event.source` is that frame's window; its origin is
 * opaque (`null`), so it says nothing. What a message means is decided by web-core's `FrameHost`.
 *
 * The frame's window stays the same object when the frame navigates, so the channel serves only
 * the document the frame loaded first: on the frame's second `load` (a link followed, a reload) it
 * closes and neither receives nor posts any more (M5-7). The app connects before the first load.
 * A navigated document can post before that `load`, so the connection also carries a random token
 * that only the first document receives (in `init`); `FrameHost` answers only messages with it.
 */
export function connectFrame(frame: object, receive: (data: unknown) => void): FrameConnection {
  if (!(frame instanceof HTMLIFrameElement)) throw new Error("connectFrame needs an iframe element");
  const iframe = frame;
  const view = iframe.ownerDocument.defaultView;
  let open = true;
  let loads = 0;
  const listener = (event: MessageEvent) => {
    if (open && event.source !== null && event.source === iframe.contentWindow) receive(event.data);
  };
  function close(): void {
    open = false;
    view?.removeEventListener("message", listener);
    iframe.removeEventListener("load", onLoad);
  }
  function onLoad(): void {
    loads += 1;
    if (loads > 1) close();
  }
  view?.addEventListener("message", listener);
  iframe.addEventListener("load", onLoad);
  return {
    token: frameToken(),
    // The frame's origin is opaque, so the only target origin that reaches it is "*" (no concrete
    // target is possible). A navigated document never gets the token, so it gets no answers once
    // it calls; only the answer to a call the first document made just before it navigated can
    // still arrive before the second `load` closes the channel.
    post: (message) => {
      if (open) iframe.contentWindow?.postMessage(message, "*");
    },
    // Custom properties inherit: the frame element sees the theme of the app around it.
    theme: (names) => themeTokens(iframe, names),
    frameSize: () => ({
      width: iframe.clientWidth,
      height: iframe.clientHeight,
      devicePixelRatio: view?.devicePixelRatio ?? 1,
    }),
    close,
  };
}

/** The computed values of theme tokens on an element; empty ones and long ones are left out. */
export function themeTokens(element: object | null, names: readonly string[]): Record<string, string> {
  const tokens: Record<string, string> = {};
  if (!(element instanceof Element)) return tokens;
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  for (const name of names) {
    const value = style?.getPropertyValue(name).trim() ?? "";
    if (value !== "" && value.length <= 200) tokens[name] = value;
  }
  return tokens;
}
