import type { Platform, SharedFilesSource } from "@fdash/web-core";

const noShares: SharedFilesSource = {
  pendingShare: () => null,
  take: () => Promise.resolve([]),
  discard: () => Promise.resolve(),
};

/** A `Platform` for component tests: records what the app asks of it, with controls for the test. */
export function fakePlatform(overrides: Partial<Platform> = {}) {
  const pointerListeners = new Set<(coarse: boolean) => void>();
  const backEntries: { onBack: () => void; removed: boolean }[] = [];
  let coarse = false;
  const platform: Platform = {
    download: () => undefined,
    applyTheme: () => undefined,
    onKeyDown: () => () => undefined,
    pickFiles: () => Promise.resolve([]),
    sharedFiles: noShares,
    vibrate: () => undefined,
    coarsePointer: () => coarse,
    onCoarsePointerChange: (listener) => {
      pointerListeners.add(listener);
      return () => pointerListeners.delete(listener);
    },
    pushBackEntry: (onBack) => {
      const entry = { onBack, removed: false };
      backEntries.push(entry);
      return () => {
        entry.removed = true;
      };
    },
    copyText: () => Promise.resolve(true),
    ...overrides,
  };
  return {
    platform,
    /** The primary pointer changes (a tablet mode, a docked mouse). */
    setCoarse(next: boolean) {
      coarse = next;
      for (const listener of pointerListeners) listener(next);
    },
    /** Back entries still in place. */
    liveBackEntries: () => backEntries.filter((entry) => !entry.removed),
    /** The user goes back: the newest entry is used. */
    goBack() {
      const entry = backEntries.filter((candidate) => !candidate.removed).at(-1);
      if (entry === undefined) return;
      entry.removed = true;
      entry.onBack();
    },
  };
}
