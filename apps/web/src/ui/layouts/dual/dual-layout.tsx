import { Splitter } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import type { LayoutProps } from "../layout-props.ts";
import { ShellFrame } from "../shell-frame.tsx";
import { JobsLineButton, PanelStatusLine, statusLineMessages } from "../status-line-slot.tsx";
import { DesktopHeader } from "./desktop-header.tsx";
import { FunctionKeys } from "./function-keys.tsx";
import { JobsCorner } from "./jobs-corner.tsx";
import { Panel } from "./panel.tsx";
import { useSplit } from "./use-split.ts";

/**
 * The dual layout (brief 11.2, 11.6): the desktop header, two panels side by side with a splitter
 * between them (the ratio per device, owner decision 2026-12-20) and, from the bottom (owner
 * decision 2026-12-21), the function-key bar, the two panels' status lines side by side (the right
 * one with the app's message and the All jobs button at its end), the jobs row across both panels
 * while something is pending, and the jobs panel rising from the top of those.
 */
export function DualLayout({ frame, header, workspace: model, bar, status, jobs }: LayoutProps) {
  const { t } = useTranslation();
  const { workspace, views, signals, quick } = model;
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
        quickSearch={quick?.panel === panel ? quick.query : null}
        message={signals.messages[panel]}
        {...(panel === 1
          ? {
              messages: statusLineMessages(t, status, { replacesCount: false, dismiss: true }),
              end: <JobsLineButton jobs={jobs} label={jobs.all.long} />,
            }
          : {})}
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
      bookmarks={model.bookmarks}
      formats={model.settings}
      focusToken={signals.focusTokens[panel]}
      editToken={signals.editTokens[panel]}
      onLongPress={model.onLongPress}
      viewportWidth={model.viewportWidth}
      {...model.listEvents(panel)}
      {...model.handlers(panel)}
    />
  );
  return (
    <ShellFrame
      slots={frame}
      header={<DesktopHeader {...header} />}
      bar={
        <div className="relative flex min-w-0 flex-col">
          <JobsCorner jobs={jobs}>
            <div
              className="grid min-w-0 grid-cols-[minmax(0,var(--split))_auto_minmax(0,1fr)]"
              style={{ "--split": `${split.ratio}%` }}
            >
              {statusAt(0)}
              <span aria-hidden="true" className="w-px bg-border" />
              {statusAt(1)}
            </div>
          </JobsCorner>
          <div className="min-w-0 border-t border-border bg-statusbar-bg">
            <FunctionKeys {...bar} />
          </div>
        </div>
      }
    >
      <main
        className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,var(--split))_auto_minmax(0,1fr)]"
        style={{ "--split": `${split.ratio}%` }}
      >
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
