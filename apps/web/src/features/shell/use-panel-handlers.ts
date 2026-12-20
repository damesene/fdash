import type { VfsPathDto } from "@fdash/contracts";
import { navigateIn, type PanelIndex, type TabLocation } from "@fdash/web-core";
import type { TFunction } from "i18next";
import { useCoreClient } from "../core-client-context.tsx";
import { errorText } from "../errors/error-text.ts";
import { resolveTypedPath } from "../panel/open-path.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

/** What a panel (or the single layout's shown tab) reports, turned into workspace changes. */
export interface PanelHandlers {
  readonly onActivateTab: (tabId: string) => void;
  readonly onNewTab: () => void;
  readonly onNavigate: (location: TabLocation) => void;
  readonly onSubmitPath: (text: string) => void;
  readonly onPathDone: () => void;
  readonly onTabMenu: (tabId: string) => void;
}

/**
 * Tab, path bar and navigation events of each panel: switching and opening tabs, opening a folder
 * (`navigateIn` respects locked tabs), typed paths resolved through the core, and the tab menu.
 */
export function usePanelHandlers(options: {
  readonly t: TFunction;
  readonly store: WorkspaceStore;
  readonly run: (commandId: string) => void;
  readonly focusList: (panel: PanelIndex) => void;
  readonly setMessage: (panel: PanelIndex, message: string | null) => void;
  readonly openTabMenu: () => void;
}) {
  const { t, store, run, focusList, setMessage } = options;
  const client = useCoreClient();
  const navigation = () => ({
    workspace: store.getState(),
    dispatch: store.dispatch,
    newTabId: store.newTabId,
  });

  const handlers = (panel: PanelIndex): PanelHandlers => ({
    onActivateTab: (tabId) => store.dispatch({ type: "activateTab", tabId }),
    onNewTab: () => {
      store.dispatch({ type: "focusPanel", panel });
      run("tab.new");
    },
    onNavigate: (location) => {
      navigateIn(navigation(), panel, location);
      focusList(panel);
    },
    onSubmitPath: (text) => {
      void resolveTypedPath(client, text).then((result) => {
        if (!result.ok) return setMessage(panel, errorText(t, result.error));
        if (result.value === null) return setMessage(panel, t("panel.pathNotFolder", { path: text }));
        navigateIn(navigation(), panel, result.value.location);
        focusList(panel);
      });
    },
    onPathDone: () => focusList(panel),
    onTabMenu: (tabId) => {
      store.dispatch({ type: "activateTab", tabId });
      options.openTabMenu();
    },
  });

  /** Opens `path` in the active panel (a bookmark, a root). */
  const openFolder = (path: VfsPathDto) => navigateIn(navigation(), store.getState().activePanel, path);

  return { handlers, openFolder };
}
