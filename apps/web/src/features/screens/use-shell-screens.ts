import { PANEL_FULL, type Platform, showFileFrom, type TabState, viewedName } from "@fdash-app/web-core";
import type { FrameDesk } from "../frames/frame-desk.ts";
import { type StartPageTask, usePageTasks } from "../plugins/use-page-tasks.ts";
import { usePlanAnswered } from "../plugins/use-plan-answered.ts";
import type { useShell } from "../shell/use-shell.ts";
import { useTabCarrier } from "../windows/use-tab-carrier.ts";
import { newsText } from "./news-text.ts";
import type { ScreensView } from "./screens-context.ts";
import type { ScreenShell } from "./tab-screen-host.ts";
import { useKeptSplits } from "./use-kept-splits.ts";
import { useScreens } from "./use-screens.ts";

export interface ShellScreensDeps {
  readonly shellState: ReturnType<typeof useShell>;
  /** The tabs on screen (web-core `tabsOnScreen`). */
  readonly shown: readonly TabState[];
  /** Whether the user is in the page of a tab. */
  readonly isAttended: (tabId: string) => boolean;
  readonly platform: Pick<Platform, "newId" | "onLeaving">;
  readonly desk: Pick<FrameDesk, "leaveField">;
}

/**
 * The described screens of the tabs, with the shell as what is around them; they go with their tab to another window. With them the
 * tasks that they and the plugins' pages start.
 */
export function useShellScreens(deps: ShellScreensDeps): {
  readonly screens: ScreensView;
  readonly startTask: StartPageTask;
} {
  const { shellState, shown, isAttended, platform } = deps;
  const { store, workspace, shell, data, tabJobs } = shellState;
  const { openDialogs } = shell.plugins;
  const { knownJobs } = data;
  const { start: startTask } = usePageTasks({
    tabJobs,
    jobs: knownJobs,
    workspace,
    isAttended,
    plugins: shell.plugins,
    dismissCard: shellState.corner.dismiss,
    onPlanWaits: (planId) => screens.open.planChanged(planId, "waiting"),
  });
  usePlanAnswered({
    t: shellState.t,
    jobs: knownJobs,
    plugins: shell.plugins,
    post: shellState.notices.setNotice,
  });
  const screens = useScreens({
    store,
    workspace,
    shown,
    screenOf: shell.viewers.screenOf,
    jobs: knownJobs,
    preview: shell.plugins.preview,
    openDialogs,
    platform,
    input: shellState.shape.input,
    splits: useKeptSplits(shellState.shape),
    shell: screenShell({ shellState, startTask, isAttended }),
  });
  shellState.carrier.current = useTabCarrier({ open: screens.open, tabJobs, openDialogs, desk: deps.desk });
  return { screens, startTask };
}

/** What the shell does for the described screens in its tabs. */
function screenShell({
  shellState: { t, i18n, store, shell, dialogs, picker, notices },
  startTask,
  isAttended,
}: Pick<ShellScreensDeps, "shellState" | "isAttended"> & { readonly startTask: StartPageTask }): ScreenShell {
  return {
    locale: i18n.language,
    isAttended,
    startTask,
    openPluginSettings: (pluginId) => {
      dialogs.openPluginSettings(pluginId);
      return null;
    },
    showFile: (tabId, path) => (showFileFrom(shell.context(), tabId, path) ? null : PANEL_FULL),
    viewFile: (tabId, path) => {
      // A viewer opens beside the active tab.
      store.dispatch({ type: "activateTab", tabId });
      shell.viewers.controls.view({ path, name: viewedName({ path }) });
      return null;
    },
    pickFolder: (title) => picker.pick({ title: title ?? t("screens.chooseFolder"), canChoose: () => true }),
    tell: (news) => notices.setNotice(newsText(t, news), "error"),
    closeTab: (tabId) => shell.run("tab.close", { targetTabId: tabId }),
  };
}
