import type { PanelIndex } from "@fdash-app/web-core";

/**
 * The element id of a dual layout panel (its path row and list), which its tab strip's active tab
 * names in `aria-controls` (WAI-ARIA tabs, audit 2026-12-21). The strip sits in the header, so the
 * two compositions share the id through this one function.
 */
export function panelElementId(index: PanelIndex): string {
  return `fdash-panel-${index}`;
}
