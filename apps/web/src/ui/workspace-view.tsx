import type { BookmarkDto, RootDto, TabSetDto, UserSettingsDto, VfsPathDto } from "@fdash/contracts";
import {
  activeTab,
  canSwipeTabs,
  INITIAL_PAGER_VIEW,
  inSelectionMode,
  type PagerView,
  type PanelIndex,
  shownTabId,
  snapToPage,
  type TabDefaults,
  type WorkspaceState,
} from "@fdash/web-core";
import { useEffect, useState } from "react";
import type { LayoutState } from "../features/layout/use-layout.ts";
import type { PanelView } from "../features/panel/use-panel-view.ts";
import type { PanelHandlers } from "../features/shell/use-panel-handlers.ts";
import type { usePanelSignals } from "../features/shell/use-panel-signals.ts";
import type { QuickSearch } from "../features/shell/use-quick-search.ts";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import type { ShellMenu } from "./app-shell-parts.ts";
import { Panel } from "./panel.tsx";
import type { ListEvents } from "./panel-parts.tsx";
import { SingleLayout } from "./single-layout.tsx";

export interface WorkspaceViewProps {
  readonly shape: LayoutState;
  readonly store: WorkspaceStore;
  readonly workspace: WorkspaceState;
  readonly views: readonly [PanelView, PanelView];
  readonly roots: readonly RootDto[];
  readonly bookmarks: readonly BookmarkDto[];
  readonly tabSets: readonly TabSetDto[];
  readonly settings: UserSettingsDto;
  readonly tabDefaults: TabDefaults;
  readonly collator: Intl.Collator;
  readonly quick: QuickSearch;
  readonly signals: ReturnType<typeof usePanelSignals>;
  readonly listEvents: (panel: PanelIndex) => ListEvents;
  readonly onLongPress: () => void;
  readonly handlers: (panel: PanelIndex) => PanelHandlers;
  readonly dragging: boolean;
  readonly run: (commandId: string, extra?: { readonly targetTabSetId?: string }) => void;
  readonly openFolder: (path: VfsPathDto) => void;
  readonly onMenu: (menu: ShellMenu) => void;
}

/**
 * The file panels in the layout the policy chose (brief 11.2, 11.3): two panels side by side, or
 * the single layout's paged tabs. Both show the same workspace model, so switching keeps it.
 */
export function WorkspaceView(props: WorkspaceViewProps) {
  const { shape, store, workspace, views, signals, quick } = props;
  const [pagerView, setPagerView] = useState<PagerView>(INITIAL_PAGER_VIEW);
  const viewportWidth = () => shape.width;

  // The "Bookmarks" page gives way when another tab is shown (keys, the strip).
  const shownId = shownTabId(workspace);
  useEffect(() => {
    if (shownId !== "") setPagerView(INITIAL_PAGER_VIEW);
  }, [shownId]);

  if (shape.layout === undefined) return null;
  if (shape.layout === "dual") {
    return (
      <main className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {([0, 1] as const).map((panel) => (
          <Panel
            key={panel}
            index={panel}
            panel={workspace.panels[panel]}
            active={workspace.activePanel === panel}
            view={views[panel]}
            roots={props.roots}
            formats={props.settings}
            quickSearch={quick?.panel === panel ? quick.query : null}
            focusToken={signals.focusTokens[panel]}
            message={signals.messages[panel]}
            editToken={signals.editTokens[panel]}
            onLongPress={props.onLongPress}
            dropTabId={null}
            viewportWidth={viewportWidth}
            {...props.listEvents(panel)}
            {...props.handlers(panel)}
          />
        ))}
      </main>
    );
  }

  const active = workspace.activePanel;
  const handlers = props.handlers(active);
  return (
    <main className="min-h-0 min-w-0 flex-1">
      <SingleLayout
        workspace={workspace}
        pagerView={pagerView}
        view={views[active]}
        roots={props.roots}
        bookmarks={props.bookmarks}
        tabSets={props.tabSets}
        formats={props.settings}
        collator={props.collator}
        quickSearch={quick?.panel === active ? quick.query : null}
        message={signals.messages[active]}
        focusToken={signals.focusTokens[active]}
        editToken={signals.editTokens[active]}
        list={props.listEvents(active)}
        onActivateTab={(tabId) => {
          setPagerView(INITIAL_PAGER_VIEW);
          handlers.onActivateTab(tabId);
        }}
        onNewTab={handlers.onNewTab}
        onNavigate={handlers.onNavigate}
        onSubmitPath={handlers.onSubmitPath}
        onPathDone={handlers.onPathDone}
        onSnap={(index) => {
          const outcome = snapToPage(store.getState(), index, {
            newTabId: store.newTabId,
            tabDefaults: props.tabDefaults,
            newTabStart: shape.deviceSettings.newTabStart,
            home: props.settings.homeFolder ?? null,
          });
          for (const action of outcome.actions) store.dispatch(action);
          setPagerView(outcome.view);
        }}
        onTabMenu={handlers.onTabMenu}
        onPathMenu={(anchor) =>
          props.onMenu(anchor === undefined ? { kind: "path" } : { kind: "path", anchor })
        }
        onLongPress={props.onLongPress}
        onRefresh={() => props.run("view.refresh")}
        canSwipe={() => canSwipeTabs({ selectionMode: inSelectionMode(activeTab(store.getState())) })}
        onOpenFolder={(path) => {
          setPagerView(INITIAL_PAGER_VIEW);
          props.openFolder(path);
        }}
        onOpenTabSet={(tabSetId) => {
          setPagerView(INITIAL_PAGER_VIEW);
          props.run("tabSet.open", { targetTabSetId: tabSetId });
        }}
        dragging={props.dragging}
        viewportWidth={viewportWidth}
      />
    </main>
  );
}
