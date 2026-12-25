import type { ListPlace, ListPlaces } from "@fdash-app/ui-kit";
import { createContext, type ReactNode, useContext, useState } from "react";

/** More than the tabs that are open at a time; a closed tab's place goes when newer ones need the room. */
const MOST_PLACES = 200;

/** Where the lists of tabs were scrolled to, by tab id, while the page lives. */
class RecentPlaces implements ListPlaces {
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
}

const ListPlacesContext = createContext<ListPlaces | null>(null);

/**
 * Keeps the places of all tabs' lists, above the layouts: a list is drawn by another component once
 * a viewer was shown, the phone's pager moved on or the layout changed.
 */
export function ListPlacesProvider({ children }: { readonly children: ReactNode }) {
  const [places] = useState(() => new RecentPlaces());
  return <ListPlacesContext value={places}>{children}</ListPlacesContext>;
}

/** `null` in a part of the app shown alone: its lists start at the top. */
export function useListPlaces(): ListPlaces | null {
  return useContext(ListPlacesContext);
}
