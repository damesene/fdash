import type { UserSettingsDto } from "@fdash-app/contracts";
import type { DeviceScreen } from "../settings/device-kind.ts";
import type { PanelIndex } from "../workspace/workspace-state.ts";
import type { UploadFile } from "./core-client.ts";
import type { NavigationHistory } from "./navigation-history.ts";
import type { SharedFilesSource } from "./shared-files.ts";

/**
 * Services of the environment the UI runs in (brief 11.1): the browser implements them in
 * `apps/web/src/infrastructure`, a desktop shell can implement them natively.
 */
export interface Platform {
  /** Starts a download of `url` (the server sends `Content-Disposition: attachment`). */
  download(url: string): void;
  /**
   * Delivers every key press of the page to `listener` (the app keymap); returns a function that
   * stops it. Kept abstract here: the listener receives the environment's key event.
   */
  onKeyDown(listener: (event: KeyEventLike) => void): () => void;
  /** Lets the user choose files to upload; an empty list when they cancel. */
  pickFiles(): Promise<readonly UploadFile[]>;
  /** Files shared with fdash by other apps (the PWA share target). */
  readonly sharedFiles: SharedFilesSource;
  /**
   * Short haptic feedback (brief 11.7 item 12: entering selection mode, a drop); does nothing
   * where the environment has none.
   */
  vibrate(durationMs: number): void;
  /**
   * Tells `leave` when the page goes away, whatever becomes of it; before that the user is asked while `isUnsent` says so.
   * Returns a function that stops it.
   */
  onLeaving(page: { readonly isUnsent: () => boolean; readonly leave: () => void }): () => void;
  /** Takes the focus out of the field the user is in: what stands in it counts as entered. */
  leaveField(): void;
  /** Whether the primary pointer is coarse (a finger), for the input policy (brief 11.3). */
  coarsePointer(): boolean;
  /**
   * Calls `listener` whenever the primary pointer changes between coarse and fine (a tablet mode,
   * a mouse docked); returns a function that stops it.
   */
  onCoarsePointerChange(listener: (coarse: boolean) => void): () => void;
  /** The device's screen, which decides whether it is a phone (`deviceKind`). */
  deviceScreen(): DeviceScreen;
  /** Calls `listener` when the screen may be another one (a device unfolded); returns a function that stops it. */
  onDeviceScreenChange(listener: () => void): () => void;
  /**
   * Puts the focus on the first button of a panel (its tabs, then the row under them). Until it goes elsewhere the arrow
   * keys, Home and End walk through them all and Escape calls `leave`.
   */
  walkButtons(panel: PanelIndex, leave: () => void): void;
  /**
   * Reports the window losing and getting the focus, being hidden and shown ({@link WindowSignal});
   * a page that starts without the focus or hidden reports it at once. Returns a function that
   * stops it.
   */
  onWindowSignal(listener: (signal: WindowSignal) => void): () => void;
  /**
   * The environment's back and forward navigation and its address (brief 11.12). Only the
   * navigation controller uses it; back entries for selection mode and dialogs go through the
   * controller, so folders, selection and dialogs share one history.
   */
  readonly history: NavigationHistory;
  /** Puts text on the system clipboard; resolves to `false` when the environment refuses. */
  copyText(text: string): Promise<boolean>;
  /**
   * Names the folder shown in the page's title (the window's or tab's name), before the app's own
   * title from the page ("Movies - fdash"); `""` leaves the app's title alone.
   */
  showFolderInTitle(folder: string): void;
  /** The current time in milliseconds since the epoch (the UI's clock; tests set it). */
  readonly now: () => number;
  /**
   * A fresh random id, a version 4 UUID (idempotency keys, new items of a module's collection).
   * Not a security token: the browser falls back to a non-cryptographic source where Web Crypto
   * is missing entirely.
   */
  readonly newId: () => string;
  /**
   * Connects to a plugin page shown in `frame`, the environment's frame element (brief 8.7):
   * `receive` gets only the messages whose source is that frame's window.
   */
  connectFrame(frame: object, receive: (data: unknown) => void): FrameConnection;
  /**
   * The current values of the given `--fd-*` theme tokens on `element`, the environment's element
   * (the UI root, where a plugin page's frame will be): a page's URL carries them so it is styled
   * from its first paint (m6-plan item 17). Empty without an element.
   */
  themeTokens(element: object | null, names: readonly string[]): Record<string, string>;
  /**
   * The version of the desktop app the UI runs in (About names it next to the core's, m6-plan
   * item 15); `undefined` in a browser.
   */
  readonly desktopVersion: string | undefined;
  /**
   * Follow the theme shown on `element` (the UI root, `null` when it is gone): the desktop app
   * recolours the window buttons it draws over the header (ADR-0028) whenever the theme changes;
   * a browser does nothing.
   */
  followTheme(element: object | null): void;
  /** Shows the theme of the settings on the whole page, also around the app. */
  showTheme(theme: ThemeSetting): void;
}

/** The theme a user chose; "system" follows the operating system. */
export type ThemeSetting = UserSettingsDto["theme"];

/**
 * What happens to the window fdash runs in: another window takes the focus (`blurred`) or gives it
 * back (`focused`), it goes out of sight (`hidden`: another tab in front, minimised) or comes back
 * (`shown`). The focus moving into a plugin's page inside the window is no `blurred`; its return
 * may report a `focused` alone.
 */
export type WindowSignal = "blurred" | "focused" | "hidden" | "shown";

/** The app's end of a plugin page's message channel. */
export interface FrameConnection {
  /**
   * A random secret for this page (frame protocol 2, M5-7): `FrameHost` sends it in `init` and
   * answers only messages that carry it. Unguessable (cryptographic randomness).
   */
  readonly token: string;
  /** Sends a message to the page (dropped while it has no window). */
  post(message: unknown): void;
  /** The current values of the given `--fd-*` theme tokens where the frame is. */
  theme(names: readonly string[]): Record<string, string>;
  /**
   * The frame's CSS size and the device pixel ratio, which a viewer's rendition is fitted to while
   * the page loads (ADR-0034, viewer use); a size of 0 is unknown.
   */
  frameSize(): { readonly width: number; readonly height: number; readonly devicePixelRatio: number };
  close(): void;
}

/** The parts of a key event the keymap reads, plus what it needs to decide and to stop the default. */
export interface KeyEventLike {
  readonly code: string;
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly isComposing: boolean;
  readonly defaultPrevented: boolean;
  /**
   * Where focus is: plain keys are only taken in a file list or on the page itself; `panel` is a
   * non-modal panel whose own commands' keys work in it (the jobs panel); `buttons` are those `walkButtons` walks.
   */
  readonly focus: "list" | "text" | "dialog" | "panel" | "buttons" | "control" | "page";
  preventDefault(): void;
}
