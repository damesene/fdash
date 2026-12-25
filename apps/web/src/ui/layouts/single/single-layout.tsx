import type { VfsPathDto } from "@fdash-app/contracts";
import { activeFolder, activeTab, canSwipeTabs, inSelectionMode, snapToPage } from "@fdash-app/web-core";
import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { contentOf } from "../../../tab-kinds/tab-contents.ts";
import { PlacesView } from "../../places-view.tsx";
import type { LayoutProps } from "../layout-props.ts";
import { ShellFrame } from "../shell-frame.tsx";
import { JobsLineButton, PanelStatusLine, statusLineMessages } from "../status-line-slot.tsx";
import { usePlacesDrawerFinger } from "./drawer-finger.ts";
import { JobsPanel } from "./jobs-panel.tsx";
import { PhoneActionBar } from "./phone-action-bar.tsx";
import { PhoneHeader } from "./phone-header.tsx";
import { PhoneTabs } from "./phone-tabs.tsx";
import { PlacesDrawer } from "./places-drawer.tsx";
import { SingleWorkspace } from "./single-workspace.tsx";

/**
 * The single layout (brief 11.2, 11.7): the phone header (the app menu and the tab strip, one row,
 * owner decision 2026-12-21), the shown tab's path bar and paged tabs and, from the bottom (owner decision 2026-12-21), the action bar, the low
 * status line (the count, or the app's message in its place, and the wide Jobs button at its end)
 * and the jobs row while something is pending, with the jobs panel rising from the top of those
 * two. Over everything below the header slides the places drawer ("Bookmarks", owner decision
 * 2026-12-22); whether it is open the shell keeps (`LayoutProps.surface`), so `places.show` can open it.
 */
export function SingleLayout({ frame, header, workspace: model, bar, status, jobs, surface }: LayoutProps) {
  const { t } = useTranslation();
  const { store, workspace, views, signals } = model;
  const placesOpen = surface.shown === "places";
  const { show, hide } = surface;
  const setPlacesOpen = useCallback((open: boolean) => (open ? show("places") : hide()), [show, hide]);
  // The layout starts on the shown tab, never under a drawer left open from before a switch.
  useEffect(() => hide(), [hide]);
  const finger = usePlacesDrawerFinger(placesOpen, setPlacesOpen);

  const active = workspace.activePanel;
  const handlers = model.handlers(active);
  const activateTab = (tabId: string) => {
    setPlacesOpen(false);
    handlers.onActivateTab(tabId);
  };
  const openFromPlaces = (path: VfsPathDto) => {
    setPlacesOpen(false);
    model.openFolder(path);
  };
  return (
    <ShellFrame
      slots={frame}
      below={(parts) => (
        <PlacesDrawer
          open={placesOpen}
          onClose={() => setPlacesOpen(false)}
          finger={finger}
          viewportWidth={model.viewportWidth}
          content={
            <PlacesView
              roots={model.roots}
              onOpen={openFromPlaces}
              sections={model.placesSections({ open: openFromPlaces, done: () => setPlacesOpen(false) })}
            />
          }
        >
          {parts}
        </PlacesDrawer>
      )}
      header={
        <PhoneHeader
          {...header}
          tabs={
            <PhoneTabs
              workspace={workspace}
              placesOpen={placesOpen}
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
              folder={activeFolder(workspace)}
              view={views[active]}
              formats={model.settings}
              label={t("panel.status", { panel: active === 0 ? t("panel.left") : t("panel.right") })}
              message={signals.messages[active]}
              messages={statusLineMessages(t, status, { replacesCount: true, dismiss: false })}
              end={<JobsLineButton jobs={jobs} label={jobs.all.short} />}
            />
          </JobsPanel>
          {model.panelFooter(active, activeTab(workspace).id)}
          {contentOf(activeTab(workspace)).actionBar ? <PhoneActionBar {...bar} /> : null}
        </>
      }
    >
      <main className="min-h-0 min-w-0 flex-1">
        <SingleWorkspace
          workspace={workspace}
          view={views[active]}
          roots={model.roots}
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
            const actions = snapToPage(store.getState(), index, {
              newTabId: store.newTabId,
              tabDefaults: model.tabDefaults,
              newTabStart: model.deviceSettings.newTabStart,
              home: model.settings.homeFolder ?? null,
            });
            for (const action of actions) store.dispatch(action);
          }}
          onPathMenu={(anchor) =>
            model.onMenu(anchor === undefined ? { kind: "path" } : { kind: "path", anchor })
          }
          pathRowEnd={model.pathRowEnd(active, activeTab(workspace).id)}
          onLongPress={model.onLongPress}
          listGesture={model.listGesture}
          listOverlay={model.listOverlay}
          canSwipe={(dragging) =>
            canSwipeTabs({ selectionMode: inSelectionMode(activeFolder(store.getState())), dragging })
          }
          drawer={finger.finger}
          viewportWidth={model.viewportWidth}
        />
      </main>
    </ShellFrame>
  );
}
