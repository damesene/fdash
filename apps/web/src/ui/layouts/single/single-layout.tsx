import {
  activeTab,
  canSwipeTabs,
  INITIAL_PAGER_VIEW,
  inSelectionMode,
  type PagerView,
  shownTabId,
  snapToPage,
} from "@fdash/web-core";
import { useEffect, useState } from "react";
import type { LayoutProps } from "../layout-props.ts";
import { ShellFrame } from "../shell-frame.tsx";
import { JobsStrip } from "./jobs-strip.tsx";
import { PhoneActionBar } from "./phone-action-bar.tsx";
import { PhoneHeader } from "./phone-header.tsx";
import { SingleWorkspace } from "./single-workspace.tsx";

/**
 * The single layout (brief 11.2, 11.7): the phone header, the shown tab with its tab strip, path
 * bar and paged tabs, the jobs' progress strip and the action bar. Which page the pager shows (the
 * phantom "Bookmarks" page) is this layout's own state.
 */
export function SingleLayout({ frame, header, workspace: model, bar, jobs }: LayoutProps) {
  const { store, workspace, views, signals, quick } = model;
  const [pagerView, setPagerView] = useState<PagerView>(INITIAL_PAGER_VIEW);

  // The "Bookmarks" page gives way when another tab is shown (keys, the strip).
  const shownId = shownTabId(workspace);
  useEffect(() => {
    if (shownId !== "") setPagerView(INITIAL_PAGER_VIEW);
  }, [shownId]);

  const active = workspace.activePanel;
  const handlers = model.handlers(active);
  return (
    <ShellFrame
      slots={frame}
      header={<PhoneHeader {...header} />}
      bar={
        <>
          <JobsStrip jobs={jobs} />
          <PhoneActionBar {...bar} />
        </>
      }
    >
      <main className="min-h-0 min-w-0 flex-1">
        <SingleWorkspace
          workspace={workspace}
          pagerView={pagerView}
          view={views[active]}
          roots={model.roots}
          bookmarks={model.bookmarks}
          tabSets={model.tabSets}
          formats={model.settings}
          collator={model.collator}
          quickSearch={quick?.panel === active ? quick.query : null}
          message={signals.messages[active]}
          focusToken={signals.focusTokens[active]}
          editToken={signals.editTokens[active]}
          list={model.listEvents(active)}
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
              tabDefaults: model.tabDefaults,
              newTabStart: model.deviceSettings.newTabStart,
              home: model.settings.homeFolder ?? null,
            });
            for (const action of outcome.actions) store.dispatch(action);
            setPagerView(outcome.view);
          }}
          onTabMenu={handlers.onTabMenu}
          onPathMenu={(anchor) =>
            model.onMenu(anchor === undefined ? { kind: "path" } : { kind: "path", anchor })
          }
          onHotlist={handlers.onHotlist}
          starRef={handlers.starRef}
          onLongPress={model.onLongPress}
          onRefresh={() => model.run("view.refresh")}
          canSwipe={() =>
            canSwipeTabs({
              selectionMode: inSelectionMode(activeTab(store.getState())),
              dragging: model.dragging,
            })
          }
          onOpenFolder={(path) => {
            setPagerView(INITIAL_PAGER_VIEW);
            model.openFolder(path);
          }}
          onOpenTabSet={(tabSetId) => {
            setPagerView(INITIAL_PAGER_VIEW);
            model.run("tabSet.open", { targetTabSetId: tabSetId });
          }}
          dragging={model.dragging}
          viewportWidth={model.viewportWidth}
        />
      </main>
    </ShellFrame>
  );
}
