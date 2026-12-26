import type { ScreenElement, ScreenElementType } from "@fdash-app/contracts";
import { childrenOf, labelOf, type ScreenDescription } from "./description.ts";

type Elements = Pick<ScreenDescription, "elements">;

/** The details of splits, whatever record they are of: each part in them by what stays the same for the next record. */
export interface DetailsPlaces {
  /** The place of an element in the details, by its id. */
  readonly placeOf: ReadonlyMap<string, string>;
  readonly idAt: ReadonlyMap<string, string>;
}

/** Another record has other ids, but the same fields: a place is the type and the label in one split. */
export function detailsPlaces({ elements }: Elements): DetailsPlaces {
  const known = PLACES.get(elements);
  if (known !== undefined) return known;
  const placeOf = new Map<string, string>();
  const idAt = new Map<string, string>();
  const take = (split: string, id: string) => {
    const element = elements.get(id);
    if (element === undefined || placeOf.has(id)) return;
    const name = [split, element.type, nameOf(element)];
    let place = JSON.stringify(name);
    for (let nth = 1; idAt.has(place); nth += 1) place = JSON.stringify([...name, nth]);
    placeOf.set(id, place);
    idAt.set(place, id);
    for (const child of childrenOf(element)) take(split, child);
  };
  for (const { type, ...split } of elements.values()) {
    if (type !== "split" || !("details" in split) || placeOf.has(split.id)) continue;
    for (const id of split.details?.children ?? []) take(split.id, id);
  }
  const places = { placeOf, idAt };
  PLACES.set(elements, places);
  return places;
}

const PLACES = new WeakMap<ReadonlyMap<string, ScreenElement>, DetailsPlaces>();

const nameOf = (element: ScreenElement) => ("title" in element ? element.title : labelOf(element));

const STAY: ReadonlySet<ScreenElementType> = new Set([
  "textField",
  "checkbox",
  "select",
  "filter",
  "section",
  "toolbar",
]);

/**
 * What names an element for frameworks that know their parts by names: a field in the details stays the same one for the next
 * record, so somebody who types there keeps the focus.
 */
export function drawnName(screen: Elements, id: string): string {
  const element = screen.elements.get(id);
  if (element === undefined || !STAY.has(element.type)) return id;
  return detailsPlaces(screen).placeOf.get(id) ?? id;
}
