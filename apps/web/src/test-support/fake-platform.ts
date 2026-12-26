import type { Platform, SharedFilesSource, WindowSignal } from "@fdash-app/web-core";
import { MemoryNavigationHistory } from "@fdash-app/web-core/testing";

const noShares: SharedFilesSource = {
  pendingShare: () => null,
  take: () => Promise.resolve([]),
  discard: () => Promise.resolve(),
};

/** A `Platform` for component tests: records what the app asks of it, with controls for the test. */
export function fakePlatform(overrides: Partial<Platform> = {}) {
  const pointerListeners = new Set<(coarse: boolean) => void>();
  const windowListeners = new Set<(signal: WindowSignal) => void>();
  let coarse = false;
  let nextId = 0;
  const platform: Platform = {
    download: () => undefined,
    onKeyDown: () => () => undefined,
    pickFiles: () => Promise.resolve([]),
    sharedFiles: noShares,
    vibrate: () => undefined,
    onLeaving: () => () => undefined,
    leaveField: () => undefined,
    coarsePointer: () => coarse,
    onCoarsePointerChange: (listener) => {
      pointerListeners.add(listener);
      return () => pointerListeners.delete(listener);
    },
    deviceScreen: () => ({ touch: false, width: 1920, height: 1080 }),
    onDeviceScreenChange: () => () => undefined,
    walkButtons: () => undefined,
    onWindowSignal: (listener) => {
      windowListeners.add(listener);
      return () => windowListeners.delete(listener);
    },
    history: new MemoryNavigationHistory(),
    copyText: () => Promise.resolve(true),
    showFolderInTitle: () => undefined,
    now: () => 0,
    newId: () => {
      nextId += 1;
      return `id-${String(nextId)}`;
    },
    themeTokens: () => ({}),
    desktopVersion: undefined,
    followTheme: () => undefined,
    showTheme: () => undefined,
    connectFrame: () => ({
      token: "fake-frame-token-0123456789",
      post: () => undefined,
      theme: () => ({}),
      frameSize: () => ({ width: 0, height: 0, devicePixelRatio: 1 }),
      close: () => undefined,
    }),
    ...overrides,
  };
  return {
    platform,
    /** The primary pointer changes (a tablet mode, a docked mouse). */
    setCoarse(next: boolean) {
      coarse = next;
      for (const listener of pointerListeners) listener(next);
    },
    /** Something happens to the window: it loses the focus, is hidden, comes back. */
    signalWindow(signal: WindowSignal) {
      for (const listener of windowListeners) listener(signal);
    },
  };
}
