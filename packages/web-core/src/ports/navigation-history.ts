/** One entry of the environment's session history: its address and the state stored with it. */
export interface NavigationHistoryEntry {
  /** The path part of the page address (`/files/media/Deep`), still URL-encoded. */
  readonly address: string;
  /** What was stored with the entry; `undefined` or foreign data for entries fdash did not write. */
  readonly state: unknown;
}

/**
 * The environment's back and forward navigation (brief 11.12): the browser's session history with
 * its address bar, Back and Forward buttons, mouse back buttons and the phone's system back. The
 * browser implements it in `apps/web/src/infrastructure`; `MemoryNavigationHistory` is the
 * in-memory one. Which entries exist and what Back does is decided by the navigation timeline.
 */
export interface NavigationHistory {
  /** Identifies this page load; entries written by another load (before a reload) carry another id. */
  readonly loadId: string;
  /** The entry shown now. */
  current(): NavigationHistoryEntry;
  /** Adds an entry after the current one (dropping the entries forward of it) and shows it. */
  push(address: string, state: unknown): void;
  /** Changes the current entry's address and state; the query and fragment stay as they are. */
  replace(address: string, state: unknown): void;
  /** Moves `delta` entries back (-1) or forward (1); the move is reported to `onPop` later. */
  go(delta: -1 | 1): void;
  /** Calls `listener` whenever another entry is shown (the user's Back or Forward, or `go`). */
  onPop(listener: (entry: NavigationHistoryEntry) => void): () => void;
}
