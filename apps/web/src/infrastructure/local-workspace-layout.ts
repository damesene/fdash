import type { StoredWorkspaceLayout, WorkspaceLayoutStore } from "@fdash-app/web-core";
import { browserStorage, type KeyValueStorage } from "./local-device-settings.ts";

/** Key of the workspace in `localStorage`. */
export const WORKSPACE_LAYOUT_KEY = "fdash.workspace";

/** Pause after the last change before the workspace is written. */
export const WORKSPACE_SAVE_DELAY_MS = 300;

/** When the adapter writes: after a pause, and at once when the page is left. */
export interface SaveTiming {
  /** Runs `write` after `delayMs`; the returned function cancels it. */
  later(write: () => void, delayMs: number): () => void;
  /** Runs `write` when the page is hidden or left (a reload, a closed tab). */
  onLeave(write: () => void): void;
}

/**
 * `WorkspaceLayoutStore` in the browser's `localStorage` (brief 10.5: the workspace per device).
 * Cursor moves change the workspace often, so only the latest value is written, after a short
 * pause or when the page is left. Reading never fails: blocked storage or a value that is not
 * JSON reads as nothing and the workspace starts fresh; a write that is refused is dropped.
 */
export function localWorkspaceLayout(
  storage: KeyValueStorage | null = browserStorage(),
  timing: SaveTiming = browserTiming(),
): WorkspaceLayoutStore {
  let pending: StoredWorkspaceLayout | undefined;
  let cancel: (() => void) | undefined;
  const write = () => {
    cancel?.();
    cancel = undefined;
    if (pending === undefined) return;
    const value = pending;
    pending = undefined;
    try {
      storage?.setItem(WORKSPACE_LAYOUT_KEY, JSON.stringify(value));
    } catch {
      // Full or blocked storage: the workspace starts fresh on the next load.
    }
  };
  timing.onLeave(write);
  return {
    load() {
      try {
        const text = storage?.getItem(WORKSPACE_LAYOUT_KEY) ?? null;
        return text === null ? undefined : (JSON.parse(text) as unknown);
      } catch {
        return undefined;
      }
    },
    save(workspace) {
      pending = workspace;
      cancel?.();
      cancel = timing.later(write, WORKSPACE_SAVE_DELAY_MS);
    },
    flush: write,
  };
}

function browserTiming(): SaveTiming {
  return {
    later(write, delayMs) {
      const timer = window.setTimeout(write, delayMs);
      return () => window.clearTimeout(timer);
    },
    onLeave(write) {
      window.addEventListener("pagehide", write);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") write();
      });
    },
  };
}
