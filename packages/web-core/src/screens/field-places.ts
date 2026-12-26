import type { ScreenElement, ScreenElementType } from "@fdash-app/contracts";
import { childrenOf, labelOf, type ScreenDescription } from "./description.ts";

type Elements = Pick<ScreenDescription, "elements">;

/** The details of splits, whatever record they are of: each part in them by what stays the same for the next record. */
export interface DetailsPlaces {
  /** The place of an element in the details, by its id. */
  readonly placeOf: ReadonlyMap<string, string>;
  readonly idAt: ReadonlyMap<string, string>;
  /** The record that the details with a place are of. */
  readonly recordOf: ReadonlyMap<string, string>;
}

/** Another record has other ids, but the same fields: a place is the type and the label, inside the same sections of one split. */
export function detailsPlaces({ elements }: Elements): DetailsPlaces {
  const known = PLACES.get(elements);
  if (known !== undefined) return known;
  const placeOf = new Map<string, string>();
  const idAt = new Map<string, string>();
  const recordOf = new Map<string, string>();
  const take = (inside: readonly string[], record: string, id: string) => {
    const element = elements.get(id);
    if (element === undefined || placeOf.has(id)) return;
    const name = [...inside, element.type, nameOf(element)];
    let place = JSON.stringify(name);
    for (let nth = 1; idAt.has(place); nth += 1) place = JSON.stringify([...name, nth]);
    placeOf.set(id, place);
    idAt.set(place, id);
    recordOf.set(place, record);
    // Two sections may have fields with the same label.
    const within = element.type === "section" ? [...inside, element.title] : inside;
    for (const child of childrenOf(element)) take(within, record, child);
  };
  for (const { type, ...split } of elements.values()) {
    if (type !== "split" || !("details" in split) || placeOf.has(split.id)) continue;
    const { record = "", children = [] } = split.details ?? {};
    for (const id of children) take([split.id], record, id);
  }
  const places = { placeOf, idAt, recordOf };
  PLACES.set(elements, places);
  return places;
}

const PLACES = new WeakMap<ReadonlyMap<string, ScreenElement>, DetailsPlaces>();

/** Whether what stands at the place of a field is still that field, and not another one that took its place. */
export const isSameField = (now: ScreenElement | undefined, then: ScreenElement | undefined): boolean =>
  now !== undefined &&
  now.type === then?.type &&
  (labelOf(now) === labelOf(then) || ("keyed" in now && now.keyed === true));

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
