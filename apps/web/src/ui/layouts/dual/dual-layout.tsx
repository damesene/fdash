import { cn, Splitter, StatusBand, StatusLineEnd } from "@fdash-app/ui-kit";
import { useTranslation } from "react-i18next";
import type { LayoutProps } from "../layout-props.ts";
import { ShellFrame } from "../shell-frame.tsx";
import { JobsLineButton, PanelStatusLine, statusLineMessages } from "../status-line-slot.tsx";
import { DesktopHeader } from "./desktop-header.tsx";
import { FunctionKeys } from "./function-keys.tsx";
import { JobsCorner } from "./jobs-corner.tsx";
import { Panel } from "./panel.tsx";
import { PanelTabs } from "./panel-tabs.tsx";
import { SPLIT_COLUMNS, STATUS_BAND_SPAN, STATUS_COLUMNS } from "./split-columns.ts";
import { useSplit } from "./use-split.ts";

/**
 * The dual layout (brief 11.2, 11.6): the desktop header with each panel's tabs above it (owner
 * decision 2026-12-21), two panels side by side with a splitter between them (the ratio per device, owner decision 2026-12-20) and, from the bottom (owner
 * decision 2026-12-21), the function-key bar, the two panels' status lines side by side with the
 * All jobs button at the right one's end and the app's message as a band over both lines up to it,
 * the jobs row across both panels while something is pending, and the jobs panel rising from the
 * top of those.
 */
export function DualLayout({ frame, header, workspace: model, bar, status, jobs }: LayoutProps) {
  const { t } = useTranslation();
  const { workspace, views, signals } = model;
  const split = useSplit(model.deviceSettings, model.saveDeviceSettings, model.viewportWidth);
  const panelName = (panel: 0 | 1) => (panel === 0 ? t("panel.left") : t("panel.right"));
  const statusAt = (panel: 0 | 1) => {
    const tab = workspace.panels[panel].tabs.find(
      (candidate) => candidate.id === workspace.panels[panel].activeTabId,
    );
    if (tab === undefined) return null;
    return (
      <PanelStatusLine
        tab={tab}
        view={views[panel]}
        formats={model.settings}
        label={t("panel.status", { panel: panelName(panel) })}
        message={signals.messages[panel]}
      />
    );
  };
  const tabsAt = (panel: 0 | 1) => {
    const handlers = model.handlers(panel);
    return (
      <PanelTabs
        index={panel}
        panel={workspace.panels[panel]}
        workspace={workspace}
        active={workspace.activePanel === panel}
        roots={model.roots}
        onActivateTab={handlers.onActivateTab}
        onNewTab={handlers.onNewTab}
        onTabMenu={handlers.onTabMenu}
        onTabClose={handlers.onTabClose}
        viewportWidth={model.viewportWidth}
      />
    );
  };
  const panelAt = (panel: 0 | 1) => (
    <Panel
      index={panel}
      panel={workspace.panels[panel]}
      active={workspace.activePanel === panel}
      view={views[panel]}
      roots={model.roots}
      formats={model.settings}
      focusToken={signals.focusTokens[panel]}
      editToken={signals.editTokens[panel]}
      onLongPress={model.onLongPress}
      viewportWidth={model.viewportWidth}
      footer={model.panelFooter(panel, workspace.panels[panel].activeTabId)}
      pathRowEnd={model.pathRowEnd(panel, workspace.panels[panel].activeTabId)}
      {...model.listEvents(panel)}
      {...model.handlers(panel)}
    />
  );
  return (
    <ShellFrame
      slots={frame}
      header={<DesktopHeader {...header} split={split.ratio} tabs={[tabsAt(0), tabsAt(1)]} />}
      bar={
        <div className="relative flex min-w-0 flex-col">
          <JobsCorner jobs={jobs}>
            <div className={STATUS_COLUMNS} style={{ "--split": `${split.ratio}%` }}>
              {statusAt(0)}
              <span aria-hidden="true" className="w-px bg-border" />
              {statusAt(1)}
              <StatusLineEnd>
                <JobsLineButton jobs={jobs} label={jobs.all.long} />
              </StatusLineEnd>
              <StatusBand
                messages={statusLineMessages(t, status, { replacesCount: false, dismiss: true })}
                className={STATUS_BAND_SPAN}
              />
            </div>
          </JobsCorner>
          <div className="min-w-0 border-t border-border bg-statusbar-bg">
            <FunctionKeys {...bar} />
          </div>
        </div>
      }
    >
      <main className={cn(SPLIT_COLUMNS, "min-h-0 flex-1")} style={{ "--split": `${split.ratio}%` }}>
        {panelAt(0)}
        <Splitter
          label={t("panel.split")}
          value={split.ratio}
          min={split.min}
          max={split.max}
          valueText={split.valueText}
          onDrag={split.onDrag}
          onDragEnd={split.onDragEnd}
          onKey={split.onKey}
          onReset={split.onReset}
        />
        {panelAt(1)}
      </main>
    </ShellFrame>
  );
}
