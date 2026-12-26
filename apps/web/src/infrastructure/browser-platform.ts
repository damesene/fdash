import { KEY_PANEL_SELECTOR } from "@fdash-app/ui-kit";
import type { KeyEventLike, Platform } from "@fdash-app/web-core";
import { BrowserNavigationHistory } from "./browser-navigation-history.ts";
import { isWalked, walkButtons } from "./button-walk.ts";
import { connectFrame, themeTokens } from "./frame-channel.ts";
import { randomUuid } from "./random-uuid.ts";
import { CacheStorageSharedFiles } from "./shared-files.ts";
import { showTheme } from "./start-theme.ts";
import { onWindowSignal } from "./window-signals.ts";

const COARSE_POINTER = "(pointer: coarse)";

/** `Platform` in a browser tab. */
/** The page's own title, kept by `showFolderInTitle`. */
let appTitle: string | undefined;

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

  showFolderInTitle(folder) {
    // The app's own title is the page's (index.html), read once before the first change.
    appTitle ??= document.title;
    document.title = folder === "" ? appTitle : `${folder} - ${appTitle}`;
  },

  onKeyDown(listener) {
    const handle = (event: KeyboardEvent) => listener(toKeyEvent(event));
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  },

  pickFiles() {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.addEventListener("change", () => resolve([...(input.files ?? [])]), { once: true });
      input.addEventListener("cancel", () => resolve([]), { once: true });
      input.click();
    });
  },

  sharedFiles: new CacheStorageSharedFiles(),

  vibrate(durationMs) {
    // Not every browser has it (desktop Safari, Firefox on desktop): then there is no feedback.
    if (typeof navigator.vibrate === "function") navigator.vibrate(durationMs);
  },

  onLeaving({ isUnsent, leave }) {
    const ask = (event: BeforeUnloadEvent) => {
      if (isUnsent()) event.preventDefault();
    };
    const hide = () => {
      // What is typed into a cell counts when its field is left.
      leaveField();
      leave();
    };
    window.addEventListener("beforeunload", ask);
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("beforeunload", ask);
      window.removeEventListener("pagehide", hide);
    };
  },

  leaveField,

  coarsePointer() {
    return window.matchMedia(COARSE_POINTER).matches;
  },

  onCoarsePointerChange(listener) {
    const query = window.matchMedia(COARSE_POINTER);
    const handle = (event: MediaQueryListEvent) => listener(event.matches);
    query.addEventListener("change", handle);
    return () => query.removeEventListener("change", handle);
  },

  deviceScreen() {
    const { width, height } = window.screen;
    return { touch: window.matchMedia(COARSE_POINTER).matches, width, height };
  },

  onDeviceScreenChange(listener) {
    const query = window.matchMedia(COARSE_POINTER);
    query.addEventListener("change", listener);
    // No event tells of another screen; the window gets another size with it.
    window.addEventListener("resize", listener);
    return () => {
      query.removeEventListener("change", listener);
      window.removeEventListener("resize", listener);
    };
  },

  walkButtons: (panel, leave) => walkButtons(document, panel, leave),

  onWindowSignal: (listener) => onWindowSignal(listener),

  history: new BrowserNavigationHistory(window),

  now: () => Date.now(),

  newId: () => randomUuid(),

  connectFrame,

  themeTokens,

  desktopVersion: undefined,

  // The browser draws its own window buttons (also over a PWA's window controls overlay).
  followTheme: () => undefined,

  showTheme: (theme) => showTheme(theme),

  async copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // No permission, an insecure context (plain HTTP on the LAN) or no clipboard at all.
      return false;
    }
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
  if (target.closest(KEY_PANEL_SELECTOR) !== null) return "panel";
  if (target.closest("dialog, [role=dialog], [role=alertdialog]") !== null) return "dialog";
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target as HTMLElement).isContentEditable
  ) {
    return "text";
  }
  if (isWalked(target)) return "buttons";
  return target.closest("[role=listbox]") === null ? "control" : "list";
}

function leaveField(): void {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}
