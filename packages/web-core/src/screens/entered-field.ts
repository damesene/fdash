import type { ScreenDescription } from "./description.ts";
import { detailsPlaces } from "./field-places.ts";
import { isForThese } from "./steps-ahead.ts";
import type { Entered, GoneTo } from "./unstored.ts";

/** Enter in a field of the details before they show the record it is for. */
export class EnteredField {
  readonly #place: string;
  readonly #goneTo: GoneTo;
  readonly #record: string | undefined;
  /** Whom what is typed next is for. */
  readonly next: Entered = {};

  constructor(screen: ScreenDescription, place: string, goneTo: GoneTo) {
    this.#place = place;
    this.#goneTo = goneTo;
    this.#record = detailsPlaces(screen).recordOf.get(place);
  }

  /** Its turn has come. Answers the field as it is now, if it is there. */
  arrived(screen: ScreenDescription): string | undefined {
    const { idAt, recordOf } = detailsPlaces(screen);
    if (isForThese({ goneTo: this.#goneTo, place: this.#place, record: this.#record }, screen))
      this.next.record = recordOf.get(this.#place);
    return idAt.get(this.#place);
  }
}
