import type { VfsPathDto } from "@fdash-app/contracts";
import {
  DetachedWindows,
  type DetachFailure,
  type Platform,
  type TabDefaults,
  type WindowHost,
  workspaceTabsOwner,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useCallback, useEffect, useRef } from "react";
import type { PostMessage } from "../shell/use-status-messages.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

export interface DetachedWindowsOptions {
  readonly t: TFunction;
  /** Absent where the environment opens no windows. */
  readonly windows: WindowHost | undefined;
  readonly store: WorkspaceStore;
  readonly platform: Pick<Platform, "newId">;
  readonly tabDefaults: TabDefaults;
  readonly homeFolder: VfsPathDto | null;
  readonly post: PostMessage;
}

const REASONS: Readonly<Record<DetachFailure, string>> = {
  blocked: "tabMenu.windowBlocked",
  closed: "tabMenu.windowClosed",
  silent: "tabMenu.windowSilent",
  refused: "tabMenu.windowRefused",
};

/** The windows with tabs of this one (ADR-0038): returns what moves a tab to a new one. */
export function useDetachedWindows(options: DetachedWindowsOptions): {
  readonly detachTab?: (tabId: string) => void;
} {
  const latest = useRef(options);
  latest.current = options;
  const { windows: host, store } = options;
  const open = useRef<DetachedWindows | null>(null);
  useEffect(() => {
    if (host === undefined) return undefined;
    const created = new DetachedWindows(
      {
        host,
        newId: () => latest.current.platform.newId(),
        later: (action, delayMs) => {
          const timer = setTimeout(action, delayMs);
          return () => clearTimeout(timer);
        },
        owner: workspaceTabsOwner({
          context: () => ({
            workspace: store.getState(),
            dispatch: store.dispatch,
            newTabId: store.newTabId,
            tabDefaults: latest.current.tabDefaults,
            homeFolder: latest.current.homeFolder,
          }),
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
  return host === undefined ? {} : { detachTab };
}
