import { fileListRowAt } from "@fdash-app/ui-kit";
import type { DropTarget, PanelIndex, Row } from "@fdash-app/web-core";
import { createContext, useContext } from "react";
import type { DragEnvironment } from "./drag-environment.ts";

/**
 * The elements a drag can be dropped on, registered by the layout: each panel shown, its file
 * list and its tab headers (the single layout registers the shown tab's list as its panel's). `targetAt` names what is under the pointer; web-core decides what a drop there
 * does (`dropVerdict`, `uploadDropVerdict`).
 */
export class DropZones {
  readonly #panels = new Map<PanelIndex, HTMLElement>();
  readonly #lists = new Map<PanelIndex, HTMLElement>();
  readonly #tabs = new Map<string, HTMLElement>();

  panel(panel: PanelIndex, element: HTMLElement | null): void {
    set(this.#panels, panel, element);
  }

  list(panel: PanelIndex, element: HTMLElement | null): void {
    set(this.#lists, panel, element);
  }

  tab(tabId: string, element: HTMLElement | null): void {
    set(this.#tabs, tabId, element);
  }

  /** The file list area registered for a panel (a touch drag scrolls it near its edges). */
  listOf(panel: PanelIndex): HTMLElement | undefined {
    return this.#lists.get(panel);
  }

  /**
   * A tab header, a row of a panel's list (named after `rowsOf`, the rows shown now), or the panel,
   * under the point; `null` outside them.
   */
  targetAt(
    environment: DragEnvironment,
    rowsOf: (panel: PanelIndex) => readonly Row[] | undefined,
    x: number,
    y: number,
  ): DropTarget | null {
    const element = environment.elementAt(x, y);
    if (element === null) return null;
    for (const [tabId, tab] of this.#tabs) if (tab.contains(element)) return { kind: "tab", tabId };
    for (const [panel, area] of this.#panels) {
      if (!area.contains(element)) continue;
      const index = this.#lists.get(panel)?.contains(element) === true ? fileListRowAt(element) : null;
      const row = index === null ? undefined : rowsOf(panel)?.[index];
      return row === undefined || index === null
        ? { kind: "panel", panel }
        : { kind: "row", panel, name: row.name, index };
    }
    return null;
  }
}

function set<K>(map: Map<K, HTMLElement>, key: K, element: HTMLElement | null): void {
  if (element === null) map.delete(key);
  else map.set(key, element);
}

/** The zones of the drag layer, what is highlighted as the drop target now, and whether items are dragged. */
export interface DropState {
  readonly zones: DropZones;
  readonly highlight: DropTarget | null;
  readonly dragging: boolean;
}

export const DropStateContext = createContext<DropState>({
  zones: new DropZones(),
  highlight: null,
  dragging: false,
});

export function useDropState(): DropState {
  return useContext(DropStateContext);
}
