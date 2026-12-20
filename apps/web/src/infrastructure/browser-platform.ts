import type { KeyEventLike, Platform } from "@fdash/web-core";

/** `Platform` in a browser tab. */
export const browserPlatform: Platform = {
  download(url) {
    const link = document.createElement("a");
    link.href = url;
    link.download = "";
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
  },

  applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
  },

  onKeyDown(listener) {
    const handle = (event: KeyboardEvent) => listener(toKeyEvent(event));
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  },
};

function toKeyEvent(event: KeyboardEvent): KeyEventLike {
  return {
    code: event.code,
    key: event.key,
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    metaKey: event.metaKey,
    isComposing: event.isComposing,
    defaultPrevented: event.defaultPrevented,
    focus: focusOf(event.target),
    preventDefault: () => event.preventDefault(),
  };
}

function focusOf(target: EventTarget | null): KeyEventLike["focus"] {
  if (!(target instanceof Element) || target === document.body) return "page";
  if (target.closest("dialog, [role=dialog]") !== null) return "dialog";
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target as HTMLElement).isContentEditable
  ) {
    return "text";
  }
  return target.closest("[role=listbox]") === null ? "control" : "list";
}
