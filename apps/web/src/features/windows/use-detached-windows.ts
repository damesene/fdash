import type { VfsPathDto } from "@fdash-app/contracts";
import {
  DetachedWindows,
  type DetachFailure,
  NO_LUGGAGE,
  type Platform,
  type TabCarrier,
  type TabDefaults,
  type WindowHost,
  workspaceTabsOwner,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { PostMessage } from "../shell/use-status-messages.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

export interface DetachedWindowsOptions {
  readonly t: TFunction;
  /** Absent where the environment opens no windows. */
  readonly windows: WindowHost | undefined;
  readonly store: WorkspaceStore;
  readonly platform: Pick<Platform, "newId" | "now">;
  readonly tabDefaults: TabDefaults;
  readonly homeFolder: VfsPathDto | null;
  readonly post: PostMessage;
  /** What goes with a tab; set once what it stands on is there. */
  readonly carrier: RefObject<TabCarrier | null>;
}

const REASONS: Readonly<Record<DetachFailure, string>> = {
  blocked: "tabMenu.windowBlocked",
  closed: "tabMenu.windowClosed",
  silent: "tabMenu.windowSilent",
  busy: "tabMenu.windowBusy",
  refused: "tabMenu.windowRefused",
};

const NO_JOBS: ReadonlySet<string> = new Set();

/** The windows with tabs of this one (ADR-0038). */
export function useDetachedWindows(options: DetachedWindowsOptions): {
  /** Moves a tab to a new one; absent where there are none. */
  readonly detachTab?: (tabId: string) => void;
  /** The jobs that belong to them: they ask and tell about those. */
  readonly jobsElsewhere: ReadonlySet<string>;
} {
  const [jobsElsewhere, setJobsElsewhere] = useState(NO_JOBS);
  const latest = useRef(options);
  latest.current = options;
  const { windows: host, store } = options;
  const open = useRef<DetachedWindows | null>(null);
  useEffect(() => {
    if (host === undefined) return undefined;
    const carrier = () => latest.current.carrier.current;
    const created = new DetachedWindows(
      {
        host,
        newId: () => latest.current.platform.newId(),
        now: () => latest.current.platform.now(),
        later: (action, delayMs) => {
          const timer = setTimeout(action, delayMs);
          return () => clearTimeout(timer);
        },
        carrier: {
          pack: (tabId) => carrier()?.pack(tabId) ?? Promise.resolve(NO_LUGGAGE),
          stay: (tabId) => carrier()?.stay(tabId),
          release: (tabId) => carrier()?.release(tabId),
        },
        owner: workspaceTabsOwner({
          context: () => ({
            workspace: store.getState(),
            dispatch: store.dispatch,
            newTabId: store.newTabId,
            tabDefaults: latest.current.tabDefaults,
            homeFolder: latest.current.homeFolder,
          }),
          carrier: { receive: (tabId, luggage) => carrier()?.receive(tabId, luggage) },
          jobsElsewhere: (ids) => setJobsElsewhere((known) => (known.size + ids.size === 0 ? known : ids)),
          stayed: (why) => latest.current.post(latest.current.t(REASONS[why]), "error"),
        }),
      },
      store.returnedWindows,
    );
    open.current = created;
    return () => {
      open.current = null;
      created.close();
    };
  }, [host, store]);
  const detachTab = useCallback((tabId: string) => open.current?.detach(tabId), []);
  return { jobsElsewhere, ...(host === undefined ? {} : { detachTab }) };
}
