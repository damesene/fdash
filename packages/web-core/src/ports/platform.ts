import type { UploadFile } from "./core-client.ts";
import type { SharedFilesSource } from "./shared-files.ts";

/**
 * Services of the environment the UI runs in (brief 11.1): the browser implements them in
 * `apps/web/src/infrastructure`, a desktop shell can implement them natively.
 */
export interface Platform {
  /** Starts a download of `url` (the server sends `Content-Disposition: attachment`). */
  download(url: string): void;
  /** Applies the colour theme of the user's settings ("system" follows the environment). */
  applyTheme(theme: "system" | "light" | "dark"): void;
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
  /** Whether the primary pointer is coarse (a finger), for the input policy (brief 11.3). */
  coarsePointer(): boolean;
  /**
   * Calls `listener` whenever the primary pointer changes between coarse and fine (a tablet mode,
   * a mouse docked); returns a function that stops it.
   */
  onCoarsePointerChange(listener: (coarse: boolean) => void): () => void;
  /**
   * Adds an entry to the environment's back navigation (the system back gesture or button): going
   * back then runs `onBack` once instead of leaving the app. The returned function removes the
   * entry when it is no longer needed, without running `onBack`; it does nothing once the entry
   * was used. Dialogs keep their own handling of back (they close first).
   */
  pushBackEntry(onBack: () => void): () => void;
  /** Puts text on the system clipboard; resolves to `false` when the environment refuses. */
  copyText(text: string): Promise<boolean>;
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
  /** Where focus is: plain keys are only taken in a file list or on the page itself. */
  readonly focus: "list" | "text" | "dialog" | "control" | "page";
  preventDefault(): void;
}
