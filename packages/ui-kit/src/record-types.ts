import type { PictureShape, PictureSource } from "./picture.tsx";
import type { Tone } from "./tone-icon.tsx";

export interface RecordColumn {
  readonly id: string;
  readonly title: string;
  /** Numbers stand at the right, in digits of one width. */
  readonly numeric?: boolean;
  /** What does not fit is left out in the middle: the end tells paths apart. */
  readonly path?: boolean;
  readonly sortable?: boolean;
  /** `fit`: as wide as what it shows; `wide`: most of the room. */
  readonly width: "fit" | "usual" | "wide";
  /** It never gets narrower, in rem. */
  readonly least: number;
  /** There is no room for it: it stands on the second line of the first column, or is left out. */
  readonly away: "below" | "hide" | undefined;
}

export interface RecordCell {
  readonly text: string;
  /** A second line; at the end of a heading. */
  readonly info?: string;
  readonly tone?: Tone;
  /** The value before a change. */
  readonly was?: string;
  readonly error?: string;
}

/** One row, formatted for display. */
export interface RecordRow {
  readonly id: string;
  /** One for each column. */
  readonly cells: readonly RecordCell[];
  /** It names the rows after it. */
  readonly heading: boolean;
  readonly picture?: PictureSource;
  /** Absent: it has no tick box. */
  readonly ticked?: boolean | "some";
  readonly level?: number;
  /** Absent: nothing lies below it. */
  readonly collapsed?: boolean;
  readonly hasActions: boolean;
  /** Something about it failed: said at its menu button. */
  readonly problem?: string;
}

/** What the table says by itself, translated. */
export interface RecordStrings {
  readonly tick: string;
  readonly collapse: string;
  readonly expand: string;
  readonly actions: string;
  /** "was {text}", read out after a changed value. */
  readonly was: (text: string) => string;
}

/** What only some rows need: a table has the room for it when one of its rows did. */
export interface RecordParts {
  /** Rows have a tick box; without them the selected ones are filled, as in a file list. */
  readonly ticks: boolean;
  readonly actions: boolean;
  readonly pictures: PictureShape | undefined;
}
