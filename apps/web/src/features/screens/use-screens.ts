import type { JobDto } from "@fdash-app/contracts";
import {
  allTabs,
  type MouseSelection,
  OpenScreens,
  type Platform,
  pageData,
  ScreenClient,
  type ScreenOption,
  type TabState,
  type WorkspaceState,
} from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import type { ShownPlan } from "../plugins/use-plan-preview.ts";
import { pluginSettingsKey } from "../plugins/use-plugin-settings.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import type { ScreensView } from "./screens-context.ts";
import { type ScreenShell, tabScreenHost } from "./tab-screen-host.ts";

const schedule = (ms: number, run: () => void) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export interface ScreensDeps {
  readonly store: WorkspaceStore;
  readonly workspace: WorkspaceState;
  /** The tabs on screen (web-core `tabsOnScreen`). */
  readonly shown: readonly TabState[];
  readonly screenOf: (pageId: string) => ScreenOption | undefined;
  /** Every job the core has told of; a new array for every list that came. */
  readonly jobs: readonly JobDto[];
  /** The plan the user is asked about now. */
  readonly preview: ShownPlan | null;
  readonly shell: ScreenShell;
  readonly platform: Pick<Platform, "newId" | "screenSplits" | "onLeaving">;
  readonly mouse: MouseSelection;
}

/**
 * Keeps the described screens of the tabs open (web-core `OpenScreens`) and tells them what happens in fdash. What they
 * ask of it is done by the shell as it is then.
 */
export function useScreens(deps: ScreensDeps): ScreensView {
  const { workspace, shown, screenOf, jobs, preview, mouse } = deps;
  const { locale } = deps.shell;
  const { screenSplits: splits } = deps.platform;
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const latest = useRef(deps);
  latest.current = deps;
  const [open] = useState(
    () =>
      new OpenScreens(({ tabId, screen }) => {
        const { store, platform } = latest.current;
        return new ScreenClient({
          client,
          pluginId: screen.pluginId,
          screenId: screen.id,
          host: tabScreenHost({ client, store, tabId, screen, shell: () => latest.current.shell }),
          schedule,
          newId: platform.newId,
        });
      }),
  );

  // First, so that one that opens now does not hear of the change twice.
  const lastLocale = useRef(locale);
  useEffect(() => {
    if (lastLocale.current !== locale) open.localeChanged(locale);
    lastLocale.current = locale;
  }, [open, locale]);
  useEffect(() => {
    open.keep(
      allTabs(workspace).flatMap((tab) => {
        const screen = screenOf(pageData(tab)?.pageId ?? "");
        return screen === undefined ? [] : [{ tabId: tab.id, screen, isShown: shown.includes(tab) }];
      }),
    );
  });
  useEffect(() => () => open.closeAll(), [open]);
  const { onLeaving } = deps.platform;
  useEffect(
    () => onLeaving({ isUnsent: () => open.isAhead, leave: () => open.sendLast() }),
    [open, onLeaving],
  );
  useEffect(() => open.jobsChanged(jobs), [open, jobs]);
  useEffect(
    () =>
      open.previewChanged(preview === null ? null : { planId: preview.plan.id, isSending: preview.sending }),
    [open, preview],
  );
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe(({ type, query }) => {
        if (type !== "updated" || query.state.status !== "success") return;
        const [, pluginId] = query.queryKey as readonly unknown[];
        const isSettings =
          JSON.stringify(query.queryKey) === JSON.stringify(pluginSettingsKey(String(pluginId)));
        if (isSettings && query.state.fetchStatus === "idle") open.settingsChanged(String(pluginId));
      }),
    [open, queryClient],
  );
  return useMemo(() => ({ screenOf, open, mouse, splits }), [screenOf, open, mouse, splits]);
}
