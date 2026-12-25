import {
  coversWindow,
  type Layout,
  offersFullWindow,
  type TabState,
  tabsOnScreen,
  type ViewerControls,
  type WorkspaceState,
} from "@fdash-app/web-core";
import { useCallback, useMemo, useState } from "react";
import type { JobCorner } from "../jobs/use-job-corner.ts";
import type { useLayout } from "../layout/use-layout.ts";

type LayoutShape = ReturnType<typeof useLayout>;

export interface ViewerWindow {
  /** What commands get; `undefined` where the form is not offered. */
  readonly control: ViewerControls["fullWindow"] | undefined;
  /** A viewer was opened: it takes the form the device remembers. */
  readonly opened: () => void;
  /** The active viewer covers the window now. */
  readonly covered: boolean;
  /** The tabs on screen now. */
  readonly onScreen: readonly TabState[];
  /** The jobs corner; asking for its panel shows the layout again, as the panel is part of it. */
  readonly corner: JobCorner;
}

/**
 * Whether the active viewer covers the window (plan 3.2) and what follows from it. The device
 * remembers the choice, but a start always shows the tabs, so it holds only once a viewer was opened
 * or the button was pressed.
 */
export function useViewerWindow(options: {
  readonly layout: Layout;
  readonly workspace: WorkspaceState;
  readonly shape: Pick<LayoutShape, "deviceSettings" | "saveDeviceSettings">;
  readonly corner: JobCorner;
}): ViewerWindow {
  const { layout, workspace, corner } = options;
  const { deviceSettings, saveDeviceSettings } = options.shape;
  const [armed, setArmed] = useState(false);
  const chosen = armed && deviceSettings.viewerFullWindow;
  const set = useCallback(
    (on: boolean) => {
      setArmed(on);
      saveDeviceSettings({ ...deviceSettings, viewerFullWindow: on });
    },
    [deviceSettings, saveDeviceSettings],
  );
  const offered = offersFullWindow(layout);
  const covered = coversWindow(layout, workspace, chosen);
  return {
    control: useMemo(() => (offered ? { on: chosen, set } : undefined), [offered, chosen, set]),
    opened: useCallback(() => setArmed(true), []),
    covered,
    onScreen: tabsOnScreen(layout, workspace, covered),
    corner: covered ? uncoveredCorner(corner, () => setArmed(false)) : corner,
  };
}

function uncoveredCorner(corner: JobCorner, uncover: () => void): JobCorner {
  const open = () => {
    uncover();
    corner.openList();
  };
  return {
    ...corner,
    toggle: open,
    openList: open,
    show: (jobId) => {
      uncover();
      corner.show(jobId);
    },
  };
}
