import type { FrameConnection } from "@fdash-app/web-core";

/**
 * The browser side of a plugin page's messages (brief 8.7): `postMessage` to and from one
 * sandboxed iframe. A message counts only when `event.source` is that frame's window; its origin is
 * opaque (`null`), so it says nothing. What a message means is decided by web-core's `FrameHost`.
 */
export function connectFrame(frame: object, receive: (data: unknown) => void): FrameConnection {
  if (!(frame instanceof HTMLIFrameElement)) throw new Error("connectFrame needs an iframe element");
  const view = frame.ownerDocument.defaultView;
  const listener = (event: MessageEvent) => {
    if (event.source !== null && event.source === frame.contentWindow) receive(event.data);
  };
  view?.addEventListener("message", listener);
  return {
    // The frame's origin is opaque, so the only target origin that reaches it is "*"; the messages
    // hold nothing the page may not see.
    post: (message) => frame.contentWindow?.postMessage(message, "*"),
    // Custom properties inherit: the frame element sees the theme of the app around it.
    theme: (names) => {
      const style = view?.getComputedStyle(frame);
      const tokens: Record<string, string> = {};
      for (const name of names) {
        const value = style?.getPropertyValue(name).trim() ?? "";
        if (value !== "" && value.length <= 200) tokens[name] = value;
      }
      return tokens;
    },
    close: () => view?.removeEventListener("message", listener),
  };
}
