/**
 * What a kind of tab draws (ADR-0038): the layouts keep the frame (the panel, the pager, the strip,
 * the module's footer) and ask the tab's kind for what is in it (`tab-contents.ts`).
 */
import type { RootDto } from "@fdash-app/contracts";
import type { MenuAnchor } from "@fdash-app/ui-kit";
import type { ListingNarrowing, PanelIndex, TabLocation, TabState } from "@fdash-app/web-core";
import type { ComponentType, ReactNode, RefObject } from "react";
import type { PanelView } from "../features/panel/use-panel-view.ts";
import type { Formats, ListEvents } from "../ui/panel-parts.tsx";

/** What a panel of the dual layout hands to the content of its active tab. */
export interface PanelContentProps extends ListEvents {
  readonly tab: TabState;
  readonly index: PanelIndex;
  /** The panel's accessible name ("Left panel"). */
  readonly panelName: string;
  readonly active: boolean;
  readonly view: PanelView;
  readonly roots: readonly RootDto[];
  readonly formats: Formats;
  readonly focusToken: number;
  readonly onNavigate: (location: TabLocation) => void;
  readonly onSubmitPath: (text: string) => void;
  /** Changes whenever the path bar should open its text field. */
  readonly editToken: number;
  /** Editing the path ended (Enter or Escape). */
  readonly onPathDone: () => void;
  readonly onPathMenu: (anchor: MenuAnchor) => void;
  /** A finger was held on the list (the pressed row was reported through `onRowPress`). */
  readonly onLongPress: () => void;
  readonly viewportWidth: () => number;
  /** What feature modules show at the end of the path row (the bookmark button). */
  readonly pathRowEnd: ReactNode;
}

/** What the single layout hands to the row above the pages. */
export interface PathRowProps {
  readonly tab: TabState;
  readonly panelName: string;
  readonly roots: readonly RootDto[];
  readonly editToken: number;
  readonly onNavigate: (location: TabLocation) => void;
  readonly onSubmitPath: (text: string) => void;
  readonly onPathDone: () => void;
  /** Opens the path menu (a long-press on the path, or its ⋮ button, at `anchor`). */
  readonly onPathMenu: (anchor?: HTMLElement) => void;
  readonly pathRowEnd: ReactNode;
  readonly viewportWidth: () => number;
}

/** What the pages of the single layout's pager share. */
export interface PagesModel {
  readonly roots: readonly RootDto[];
  readonly formats: Formats;
  readonly collator: Intl.Collator;
  /** How a tab's view is narrowed (type to filter): a neighbour shows what it will show. */
  readonly narrowing: (tab: TabState) => ListingNarrowing | null;
  readonly focusToken: number;
  readonly list: ListEvents;
}

/** A page beside the shown one: rendered for paging, but out of reach (inert) until shown. */
export interface NeighbourProps {
  readonly tab: TabState;
  /** The accessible name of the page. */
  readonly name: string;
  readonly model: PagesModel;
}

/** The page in view. */
export interface PageProps extends NeighbourProps {
  readonly panel: PanelIndex;
  readonly view: PanelView;
  /** The page's scrolling element: a pull down counts only at its top. */
  readonly scrollRef: RefObject<HTMLDivElement | null>;
}

export interface TabContent {
  /** In a panel of the dual layout: all of it but the module's footer. */
  readonly Panel: ComponentType<PanelContentProps>;
  /** The row above the pages of the single layout; `null`: the page takes its place. */
  readonly PathRow: ComponentType<PathRowProps> | null;
  /** The shown page of the single layout. */
  readonly Page: ComponentType<PageProps>;
  readonly Neighbour: ComponentType<NeighbourProps>;
  /** Over the whole window instead of in its panel, for a kind that can be (`coversWindow`). */
  readonly Window: ComponentType<{ readonly tab: TabState }> | null;
  /** The single layout's action bar has something to act on; without it the page is the taller. */
  readonly actionBar: boolean;
}

/** The box of a page of the pager: its content fills it and never spills. */
export const PAGE = "grid min-h-0 min-w-0 overflow-hidden";
