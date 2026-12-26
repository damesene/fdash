import { type Platform, showFileFrom, type TabState, viewedName, withScreenSplit } from "@fdash-app/web-core";
import { useMemo } from "react";
import type { StartPageTask } from "../plugins/use-page-tasks.ts";
import type { useShell } from "../shell/use-shell.ts";
import type { ScreensView } from "./screens-context.ts";
import type { ScreenShell } from "./tab-screen-host.ts";
import { useScreens } from "./use-screens.ts";

export interface ShellScreensDeps {
  readonly shellState: ReturnType<typeof useShell>;
  /** The tabs on screen (web-core `tabsOnScreen`). */
  readonly shown: readonly TabState[];
  readonly startTask: StartPageTask;
  readonly platform: Pick<Platform, "newId">;
}

/** The described screens of the tabs, with the shell as what is around them. */
export function useShellScreens({ shellState, shown, startTask, platform }: ShellScreensDeps): ScreensView {
  const { store, workspace, shell, data, settings } = shellState;
  const { state, saveState } = shellState.shape;
  const splits = useMemo(
    () => ({
      shares: state.screenSplits,
      onMoved: (screen: string, share: number | undefined) =>
        saveState(withScreenSplit(state, screen, share)),
    }),
    [state, saveState],
  );
  return useScreens({
    store,
    workspace,
    shown,
    screenOf: shell.viewers.screenOf,
    jobs: data.knownJobs,
    preview: shell.plugins.preview,
    platform,
    mouse: settings.mouseSelection,
    splits,
    shell: screenShell({ shellState, startTask }),
  });
}

/** What the shell does for the described screens in its tabs. */
function screenShell({
  shellState: { t, i18n, store, shell, dialogs, picker },
  startTask,
}: Pick<ShellScreensDeps, "shellState" | "startTask">): ScreenShell {
  return {
    locale: i18n.language,
    startTask,
    openPluginSettings: dialogs.openPluginSettings,
    showFile: (tabId, path) => showFileFrom(shell.context(), tabId, path),
    viewFile: (tabId, path) => {
      // A viewer opens beside the active tab.
      store.dispatch({ type: "activateTab", tabId });
      shell.viewers.controls.view({ path, name: viewedName({ path }) });
    },
    pickFolder: (title) => picker.pick({ title: title ?? t("screens.chooseFolder"), canChoose: () => true }),
    closeTab: (tabId) => shell.run("tab.close", { targetTabId: tabId }),
  };
}
