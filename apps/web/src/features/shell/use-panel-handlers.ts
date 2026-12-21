import type { VfsPathDto } from "@fdash/contracts";
import type { MenuAnchor } from "@fdash/ui-kit";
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
  /** Opens a tab's menu: at the pointer with a mouse (`anchor`), as a sheet with a finger. */
  readonly onTabMenu: (tabId: string, anchor?: MenuAnchor) => void;
  /** A right click on the path bar: the path menu at the pointer, for this panel's tab. */
  readonly onPathMenu: (anchor: MenuAnchor) => void;
  /** A middle click on a tab: close it (`tab.close` on that tab). */
  readonly onTabClose: (tabId: string) => void;
  /** The path row's star: this panel's bookmark hotlist at the star. */
  readonly onHotlist: (anchor: HTMLElement) => void;
  /** Receives the path row's star (Ctrl+D opens the hotlist there). */
  readonly starRef: (element: HTMLElement | null) => void;
}

/**
 * Tab, path bar and navigation events of each panel: switching and opening tabs, opening a folder
 * (`navigateIn` respects locked tabs), typed paths resolved through the core, and the tab menu.
 */
export function usePanelHandlers(options: {
  readonly t: TFunction;
  readonly store: WorkspaceStore;
  readonly run: (commandId: string, extra?: { readonly targetTabId?: string }) => void;
  readonly focusList: (panel: PanelIndex) => void;
  readonly setMessage: (panel: PanelIndex, message: string | null) => void;
  /** Opens the tab menu and the path menu (the shell's menus). */
  readonly menus: {
    readonly openTabMenu: (anchor?: MenuAnchor) => void;
    readonly openPathMenu: (anchor: MenuAnchor) => void;
    readonly openHotlist: (panel: PanelIndex, anchor: MenuAnchor) => void;
    readonly starElement: (panel: PanelIndex) => (element: HTMLElement | null) => void;
  };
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
        // A path other than the shown folder starts a new breadcrumb trail; the same one keeps it.
        navigateIn(navigation(), panel, result.value.location, null, { freshTrail: true });
        focusList(panel);
      });
    },
    onPathDone: () => focusList(panel),
    onTabMenu: (tabId, anchor) => {
      store.dispatch({ type: "activateTab", tabId });
      options.menus.openTabMenu(anchor);
    },
    onPathMenu: (anchor) => {
      store.dispatch({ type: "focusPanel", panel });
      options.menus.openPathMenu(anchor);
    },
    onTabClose: (tabId) => run("tab.close", { targetTabId: tabId }),
    onHotlist: (anchor) => options.menus.openHotlist(panel, anchor),
    starRef: options.menus.starElement(panel),
  });

  /** Opens `path` in the active panel (a bookmark, a root). */
  const openFolder = (path: VfsPathDto) => navigateIn(navigation(), store.getState().activePanel, path);

  return { handlers, openFolder };
}
