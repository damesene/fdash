import { buttonArea, cn, MENU_BOUNDARY_MARK } from "@fdash-app/ui-kit";
import type { PanelState } from "@fdash-app/web-core";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useDropState } from "../../../features/drag/drop-zones.ts";
import type { PanelContentProps } from "../../../tab-kinds/tab-content.ts";
import { contentOf } from "../../../tab-kinds/tab-contents.ts";
import { DROP_OVER } from "../../panel-parts.tsx";
import { panelElementId } from "./panel-element-id.ts";

export interface PanelProps extends Omit<PanelContentProps, "tab" | "panelName"> {
  readonly panel: PanelState;
  /** What feature modules show at the bottom of the panel (the filter input), under the content. */
  readonly footer: ReactNode;
}

/**
 * One panel of the dual layout: the frame around what its active tab's kind draws (`contentOf`); its
 * tabs are in the header above it (`PanelTabs`, owner decision 2026-12-21) and its status line sits
 * under the jobs row with the other panel's (`DualLayout`). The panel is a drop zone of a drag
 * (`DropZones`), outlined while the drop would go to its folder.
 * Menus anchored in it stay inside it when they fit (`MENU_BOUNDARY_MARK`, owner decision
 * 2026-12-22).
 */
export function Panel({ panel, footer, ...props }: PanelProps) {
  const { t } = useTranslation();
  const tab = panel.tabs.find((candidate) => candidate.id === panel.activeTabId);
  if (tab === undefined) throw new Error("Workspace invariant broken: the active tab is not in its panel");
  const panelName = props.index === 0 ? t("panel.left") : t("panel.right");
  const { zones, highlight } = useDropState();
  const { Panel: Content } = contentOf(tab);
  return (
    <section
      {...MENU_BOUNDARY_MARK}
      {...buttonArea(props.index)}
      id={panelElementId(props.index)}
      ref={(element) => zones.panel(props.index, element)}
      className={cn(
        "grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto]",
        highlight?.kind === "panel" && highlight.panel === props.index && DROP_OVER,
      )}
      aria-label={panelName}
    >
      <Content {...props} tab={tab} panelName={panelName} />
      <div className="min-w-0">{footer}</div>
    </section>
  );
}
