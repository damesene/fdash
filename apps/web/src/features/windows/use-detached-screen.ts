import type { ErrorBody, JobDto } from "@fdash-app/contracts";
import { type OpenDialogs, type Platform, screenById } from "@fdash-app/web-core";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { useFolderPicker } from "../folder-picker/use-folder-picker.ts";
import type { LayoutState } from "../layout/use-layout.ts";
import type { StartPageTask } from "../plugins/use-page-tasks.ts";
import type { ShownPlan } from "../plugins/use-plan-preview.ts";
import { usePluginList } from "../plugins/use-plugin-list.ts";
import { newsText } from "../screens/news-text.ts";
import type { ScreensView } from "../screens/screens-context.ts";
import { useKeptSplits } from "../screens/use-kept-splits.ts";
import { useScreens } from "../screens/use-screens.ts";
import type { PostMessage } from "../shell/use-status-messages.ts";
import { useWorkspace, type WorkspaceStore } from "../workspace/workspace-store.ts";

export interface DetachedScreenDeps {
  readonly store: WorkspaceStore;
  readonly platform: Platform;
  readonly shape: LayoutState;
  /** Every job the core has told of. */
  readonly jobs: readonly JobDto[];
  readonly preview: ShownPlan | null;
  readonly openDialogs: OpenDialogs;
  readonly isAttended: (tabId: string) => boolean;
  readonly startTask: StartPageTask;
  readonly picker: ReturnType<typeof useFolderPicker>;
  /** Tells the user that something needs the panels, and answers so. */
  readonly noPanels: () => ErrorBody;
  readonly post: PostMessage;
  readonly close: () => void;
}

/** The described screen in a window with one tab, if its tab shows one, with what this window does for it. */
export function useDetachedScreen(deps: DetachedScreenDeps): ScreensView {
  const { t, i18n } = useTranslation();
  const { store, platform, shape, picker, noPanels, post } = deps;
  const workspace = useWorkspace(store);
  const plugins = usePluginList().data;
  return useScreens({
    store,
    workspace,
    shown: workspace.panels.flatMap(({ tabs }) => tabs),
    screenOf: useCallback((id: string) => screenById(plugins ?? [], id), [plugins]),
    jobs: deps.jobs,
    preview: deps.preview,
    openDialogs: deps.openDialogs,
    platform,
    input: shape.input,
    splits: useKeptSplits(shape),
    shell: {
      locale: i18n.language,
      isAttended: deps.isAttended,
      startTask: deps.startTask,
      openPluginSettings: noPanels,
      showFile: noPanels,
      viewFile: noPanels,
      pickFolder: (title) =>
        picker.pick({ title: title ?? t("screens.chooseFolder"), canChoose: () => true }),
      tell: (news) => post(newsText(t, news), "error"),
      closeTab: deps.close,
    },
  });
}
