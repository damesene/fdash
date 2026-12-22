import { activeTab, canSwipeTabs, INITIAL_PAGER_VIEW, inSelectionMode, snapToPage } from "@fdash/web-core";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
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
 * "Bookmarks" page) the shell keeps (`usePagerView`), so `bookmarks.show` can turn it there.
 */
export function SingleLayout({ frame, header, workspace: model, bar, status, jobs }: LayoutProps) {
  const { t } = useTranslation();
  const { store, workspace, views, signals } = model;
  const { view: pagerView, setView: setPagerView } = model.pager;
  // The layout starts on the shown tab, never on a "Bookmarks" page left from before a switch.
  useEffect(() => setPagerView(INITIAL_PAGER_VIEW), [setPagerView]);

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
              placesShown={pagerView.placesShown}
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
              message={signals.messages[active]}
              messages={statusLineMessages(t, status, { replacesCount: true, dismiss: false })}
              end={<JobsLineButton jobs={jobs} label={jobs.all.short} />}
            />
          </JobsPanel>
          {model.panelFooter(active, activeTab(workspace).id)}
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
          tabSets={model.tabSets}
          formats={model.settings}
          collator={model.collator}
          narrowing={model.narrowing}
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
          pathRowEnd={model.pathRowEnd(active, activeTab(workspace).id)}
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
          placesSections={model.placesSections({
            open: (path) => {
              setPagerView(INITIAL_PAGER_VIEW);
              model.openFolder(path);
            },
            done: () => setPagerView(INITIAL_PAGER_VIEW),
          })}
          viewportWidth={model.viewportWidth}
        />
      </main>
    </ShellFrame>
  );
}
