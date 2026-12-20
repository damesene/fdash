import { MemoryNavigationHistory, type Platform, type SharedFilesSource } from "@fdash/web-core";

const noShares: SharedFilesSource = {
  pendingShare: () => null,
  take: () => Promise.resolve([]),
  discard: () => Promise.resolve(),
};

/** A `Platform` for component tests: records what the app asks of it, with controls for the test. */
export function fakePlatform(overrides: Partial<Platform> = {}) {
  const pointerListeners = new Set<(coarse: boolean) => void>();
  let coarse = false;
  const platform: Platform = {
    download: () => undefined,
    onKeyDown: () => () => undefined,
    pickFiles: () => Promise.resolve([]),
    sharedFiles: noShares,
    vibrate: () => undefined,
    coarsePointer: () => coarse,
    onCoarsePointerChange: (listener) => {
      pointerListeners.add(listener);
      return () => pointerListeners.delete(listener);
    },
    history: new MemoryNavigationHistory(),
    copyText: () => Promise.resolve(true),
    now: () => 0,
    ...overrides,
  };
  return {
    platform,
    /** The primary pointer changes (a tablet mode, a docked mouse). */
    setCoarse(next: boolean) {
      coarse = next;
      for (const listener of pointerListeners) listener(next);
    },
  };
}
