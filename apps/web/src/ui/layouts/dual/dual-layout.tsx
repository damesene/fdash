import { Splitter } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import type { LayoutProps } from "../layout-props.ts";
import { ShellFrame } from "../shell-frame.tsx";
import { DesktopHeader } from "./desktop-header.tsx";
import { FunctionKeys } from "./function-keys.tsx";
import { JobsCorner } from "./jobs-corner.tsx";
import { Panel } from "./panel.tsx";
import { useSplit } from "./use-split.ts";

/**
 * The dual layout (brief 11.2, 11.6): the desktop header, two panels side by side with a splitter
 * between them (the ratio per device, owner decision 2026-12-20), the jobs bar while something is
 * pending (owner decision 2026-12-21) with the jobs panel rising from it, and the function-key bar.
 */
export function DualLayout({ frame, header, workspace: model, bar, jobs }: LayoutProps) {
  const { t } = useTranslation();
  const { workspace, views, signals, quick } = model;
  const split = useSplit(model.deviceSettings, model.saveDeviceSettings, model.viewportWidth);
  const panelAt = (panel: 0 | 1) => (
    <Panel
      index={panel}
      panel={workspace.panels[panel]}
      active={workspace.activePanel === panel}
      view={views[panel]}
      roots={model.roots}
      bookmarks={model.bookmarks}
      formats={model.settings}
      quickSearch={quick?.panel === panel ? quick.query : null}
      focusToken={signals.focusTokens[panel]}
      message={signals.messages[panel]}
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
          <JobsCorner jobs={jobs} />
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
