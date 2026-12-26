import { checkViewState, type ErrorBody, type ScreenFile, type VfsPathDto } from "@fdash-app/contracts";
import {
  type CoreClient,
  findTab,
  frameJob,
  NOT_IN_PAGE,
  pageData,
  type ScreenHost,
  type ScreenNews,
  type ScreenOption,
  savePageState,
  viewedName,
} from "@fdash-app/web-core";
import type { StartPageTask } from "../plugins/use-page-tasks.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

/** What screens ask of the shell around them. */
export interface ScreenShell {
  readonly locale: string;
  /** Whether the user is in the screen of this tab: only then may it take them elsewhere (ADR-0045). */
  readonly isAttended: (tabId: string) => boolean;
  readonly startTask: StartPageTask;
  /** These three answer why they did not, `null` when they did: a window of its own has no panels and no settings. */
  readonly openPluginSettings: (pluginId: string) => ErrorBody | null;
  readonly showFile: (tabId: string, path: VfsPathDto) => ErrorBody | null;
  readonly viewFile: (tabId: string, path: VfsPathDto) => ErrorBody | null;
  /** The user chooses a folder; `null`: none. */
  readonly pickFolder: (title: string | undefined) => Promise<VfsPathDto | null>;
  readonly closeTab: (tabId: string) => void;
  /** Something of a screen whose tab is closed. */
  readonly tell: (news: ScreenNews) => void;
}

/** What fdash does for the screen in a tab. `shell` answers with the shell as it is now. */
export function tabScreenHost(options: {
  readonly client: CoreClient;
  readonly store: WorkspaceStore;
  readonly tabId: string;
  readonly screen: ScreenOption;
  readonly shell: () => ScreenShell;
}): ScreenHost {
  const { client, store, tabId, screen, shell } = options;
  const data = () => {
    const tab = findTab(store.getState(), tabId);
    return tab === undefined ? undefined : pageData(tab);
  };
  return {
    opening: () => {
      const known = data();
      return {
        locale: shell().locale,
        ...(known?.files == null ? {} : { files: [...known.files] }),
        ...(known?.state == null ? {} : { state: known.state }),
      };
    },
    saveState: (state) => {
      const checked = checkViewState(state);
      if (!checked.ok) return refusal("VALIDATION_ERROR", checked.problem);
      savePageState(
        { workspace: store.getState(), dispatch: store.dispatch },
        tabId,
        screen.id,
        checked.state,
      );
      return null;
    },
    startTask: (task) => shell().startTask(tabId, screen.pluginId, task),
    cancelTask: (jobId) => client.cancelJob({ params: { id: jobId } }),
    findJob: async (jobId) => {
      const found = await client.getJob({ params: { id: jobId } });
      if (found.ok) return frameJob(found.value, screen.pluginId) ?? "gone";
      return found.error.kind === "api" && found.error.code === "NOT_FOUND" ? "gone" : "unknown";
    },
    openSettings: () => {
      if (!shell().isAttended(tabId)) return NOT_IN_PAGE;
      return shell().openPluginSettings(screen.pluginId);
    },
    showFile: (path, isOpened) => {
      if (!shell().isAttended(tabId)) return NOT_IN_PAGE;
      return isOpened ? shell().viewFile(tabId, path) : shell().showFile(tabId, path);
    },
    chooseFiles: async (title) => {
      if (!shell().isAttended(tabId)) return NOT_IN_PAGE;
      const path = await shell().pickFolder(title);
      return path === null ? [] : [folderFile(path)];
    },
    close: () => shell().closeTab(tabId),
    tell: (news) => shell().tell(news),
  };
}

const refusal = (code: ErrorBody["code"], message: string): ErrorBody => ({ code, message });

function folderFile(path: VfsPathDto): ScreenFile {
  return {
    path,
    kind: "directory",
    displayName: viewedName({ path }) || path.rootId,
  };
}
