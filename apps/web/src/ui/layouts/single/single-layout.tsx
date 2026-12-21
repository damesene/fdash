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
import { useTranslation } from "react-i18next";
import { bookmarkRowActions } from "../../bookmark-rows.tsx";
import type { LayoutProps } from "../layout-props.ts";
import { ShellFrame } from "../shell-frame.tsx";
import { JobsLineButton, PanelStatusLine, statusLineMessages } from "../status-line-slot.tsx";
import { JobsPanel } from "./jobs-panel.tsx";
import { PhoneActionBar } from "./phone-action-bar.tsx";
import { PhoneHeader } from "./phone-header.tsx";
import { PhoneTabs } from "./phone-tabs.tsx";
import { SingleWorkspace } from "./single-workspace.tsx";

/**
 * The single layout (brief 11.2, 11.7): the phone header (the app menu and the tab strip, one row,
 * owner decision 2026-12-21), the shown tab's path bar and paged tabs and, from the bottom (owner decision 2026-12-21), the action bar, the low
 * status line (the count, or the app's message in its place, and the wide Jobs button at its end)
 * and the jobs row while something is pending, with the jobs panel rising from the top of those
 * two. Which page the pager shows (the phantom
 * "Bookmarks" page) is this layout's own state.
 */
export function SingleLayout({ frame, header, workspace: model, bar, status, jobs }: LayoutProps) {
  const { t } = useTranslation();
  const { store, workspace, views, signals, quick } = model;
  const [pagerView, setPagerView] = useState<PagerView>(INITIAL_PAGER_VIEW);

  // The "Bookmarks" page gives way when another tab is shown (keys, the strip).
  const shownId = shownTabId(workspace);
  useEffect(() => {
    if (shownId !== "") setPagerView(INITIAL_PAGER_VIEW);
  }, [shownId]);

  const active = workspace.activePanel;
  const handlers = model.handlers(active);
  const activateTab = (tabId: string) => {
    setPagerView(INITIAL_PAGER_VIEW);
    handlers.onActivateTab(tabId);
  };
  return (
    <ShellFrame
      slots={frame}
      header={
        <PhoneHeader
          {...header}
          tabs={
            <PhoneTabs
              workspace={workspace}
              bookmarksShown={pagerView.bookmarksShown}
              roots={model.roots}
              onActivateTab={activateTab}
              onNewTab={handlers.onNewTab}
              onTabMenu={handlers.onTabMenu}
              onTabClose={handlers.onTabClose}
              viewportWidth={model.viewportWidth}
            />
          }
        />
      }
      bar={
        <>
          <JobsPanel jobs={jobs}>
            <PanelStatusLine
              tab={activeTab(workspace)}
              view={views[active]}
              formats={model.settings}
              label={t("panel.status", { panel: active === 0 ? t("panel.left") : t("panel.right") })}
              quickSearch={quick?.panel === active ? quick.query : null}
              message={signals.messages[active]}
              messages={statusLineMessages(t, status, { replacesCount: true, dismiss: false })}
              end={<JobsLineButton jobs={jobs} label={jobs.all.short} />}
            />
          </JobsPanel>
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
          focusToken={signals.focusTokens[active]}
          editToken={signals.editTokens[active]}
          list={model.listEvents(active)}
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
          onPathMenu={(anchor) =>
            model.onMenu(anchor === undefined ? { kind: "path" } : { kind: "path", anchor })
          }
          onHotlist={handlers.onHotlist}
          starRef={handlers.starRef}
          onLongPress={model.onLongPress}
          onRefresh={() => model.run("view.refresh")}
          canSwipe={(dragging) =>
            canSwipeTabs({ selectionMode: inSelectionMode(activeTab(store.getState())), dragging })
          }
          onOpenFolder={(path) => {
            setPagerView(INITIAL_PAGER_VIEW);
            model.openFolder(path);
          }}
          onOpenTabSet={(tabSetId) => {
            setPagerView(INITIAL_PAGER_VIEW);
            model.run("tabSet.open", { targetTabSetId: tabSetId });
          }}
          bookmarkActions={bookmarkRowActions(t, bar.registry, bar.context, model.run)}
          viewportWidth={model.viewportWidth}
        />
      </main>
    </ShellFrame>
  );
}
