import { PANEL_FULL, type Platform, showFileFrom, type TabState, viewedName } from "@fdash-app/web-core";
import type { StartPageTask } from "../plugins/use-page-tasks.ts";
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
  readonly startTask: StartPageTask;
  /** Whether the user is in the page of a tab. */
  readonly isAttended: (tabId: string) => boolean;
  readonly platform: Pick<Platform, "newId" | "onLeaving" | "leaveField">;
}

/** The described screens of the tabs, with the shell as what is around them; they go with their tab to another window. */
export function useShellScreens(deps: ShellScreensDeps): ScreensView {
  const { shellState, shown, startTask, isAttended, platform } = deps;
  const { store, workspace, shell, data } = shellState;
  const view = useScreens({
    store,
    workspace,
    shown,
    screenOf: shell.viewers.screenOf,
    jobs: data.knownJobs,
    preview: shell.plugins.preview,
    platform,
    input: shellState.shape.input,
    splits: useKeptSplits(shellState.shape),
    shell: screenShell({ shellState, startTask, isAttended }),
  });
  shellState.carrier.current = useTabCarrier({ open: view.open, tabJobs: shellState.tabJobs, platform });
  return view;
}

/** What the shell does for the described screens in its tabs. */
function screenShell({
  shellState: { t, i18n, store, shell, dialogs, picker, notices },
  startTask,
  isAttended,
}: Pick<ShellScreensDeps, "shellState" | "startTask" | "isAttended">): ScreenShell {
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
