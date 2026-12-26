import type { TabLuggage } from "@fdash-app/contracts";
import type { ListPlace, ListPlaces } from "@fdash-app/ui-kit";
import { createContext, type ReactNode, useContext, useState } from "react";

/** More than the tabs that are open at a time; a closed tab's place goes when newer ones need the room. */
const MOST_PLACES = 200;

/** Names of one tab begin with its id; what follows says which list in it. */
export const placeId = (tabId: string, list: string): string => `${tabId} ${list}`;

/** Where the lists of tabs were scrolled to, while the page lives: by tab id, and by `placeId` for one of several in a tab. */
export class RecentPlaces implements ListPlaces {
  readonly #places = new Map<string, ListPlace>();

  get(id: string): ListPlace | undefined {
    return this.#places.get(id);
  }

  set(id: string, place: ListPlace): void {
    this.#places.delete(id);
    this.#places.set(id, place);
    const [oldest] = this.#places.keys();
    if (this.#places.size > MOST_PLACES && oldest !== undefined) this.#places.delete(oldest);
  }

  /** The places in a tab, for another window. */
  ofTab(tabId: string): TabLuggage["places"] {
    const prefix = placeId(tabId, "");
    return [...this.#places].flatMap(([id, place]) =>
      id.startsWith(prefix) ? [{ id: id.slice(prefix.length), place }] : [],
    );
  }

  /** Those that came from another window, where the tab had another id. */
  receive(tabId: string, places: TabLuggage["places"]): void {
    for (const { id, place } of places) this.set(placeId(tabId, id), place);
  }
}

const ListPlacesContext = createContext<RecentPlaces | null>(null);

/**
 * Keeps the places of all tabs' lists, above the layouts: a list is drawn by another component once
 * a viewer was shown, the phone's pager moved on or the layout changed.
 */
export function ListPlacesProvider({ children }: { readonly children: ReactNode }) {
  const [places] = useState(() => new RecentPlaces());
  return <ListPlacesContext value={places}>{children}</ListPlacesContext>;
}

/** `null` in a part of the app shown alone: its lists start at the top. */
export function useListPlaces(): RecentPlaces | null {
  return useContext(ListPlacesContext);
}
