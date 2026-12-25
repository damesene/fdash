import type { FilterState } from "@fdash-app/web-core";

/** The filters and which tab's input should take the focus (`token` grows with each request). */
export interface FilterSnapshot {
  readonly filters: FilterState;
  readonly focus: { readonly tabId: string; readonly token: number } | null;
}

/** What the filter input reads and calls (the module's runtime). */
export interface FilterInputSource {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => FilterSnapshot;
  /** The input has the focus: an input drawn again later (its tab was left for a viewer) does not take it. */
  readonly focusTaken: () => void;
  readonly setQuery: (tabId: string, query: string) => void;
  readonly enter: (tabId: string) => void;
  readonly move: (tabId: string, direction: "up" | "down") => void;
  readonly closeByCommand: (tabId: string) => void;
}
