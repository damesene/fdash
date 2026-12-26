import type { ScreenPicture, ScreenPictureShape, ScreenTone } from "@fdash-app/contracts";
import type { ButtonPart } from "./button.ts";
import type { NumberRange } from "./numbers.ts";
import type { Handled, Nothing, Part, PartOptions, Parts } from "./part.ts";

/** What a cell shows: a text or a number alone, or with a second line and a tone. */
export type Cell =
  | string
  | number
  | false
  | null
  | undefined
  | {
      readonly text: string;
      /** A second line. */
      readonly info?: string | undefined;
      readonly tone?: ScreenTone | undefined;
      /** The value before, where the cell shows a change. */
      readonly was?: string | undefined;
      /** What is wrong with the value. */
      readonly error?: string | undefined;
    };

interface AnyColumn<Row> {
  readonly title: string;
  /** Names the column where two have one title; no two may have the same. */
  readonly key?: string | undefined;
  readonly value: (row: Row) => Cell;
  /**
   * The user can sort by the column: by what the cells show, or by a value of the row. The rows of each group are sorted among
   * themselves.
   */
  readonly sort?: true | ((row: Row) => string | number) | undefined;
  /** Whether the cell of a row can be edited; without it all can, as far as the column has `onEdit`. */
  readonly editable?: ((row: Row) => boolean) | undefined;
  /** `fit`: no wider than what it shows. `wide`: it gets most of the room. */
  readonly width?: "fit" | "wide" | undefined;
  /** In a narrow tab: on the second line of the first column, or left out. */
  readonly narrow?: "below" | "hide" | undefined;
}

export interface TextColumn<Row> extends AnyColumn<Row> {
  /** `path`: what does not fit is left out in the middle. */
  readonly kind?: "path" | undefined;
  readonly required?: undefined;
  /** Values the user may take while a cell is edited; any other one counts too. */
  readonly suggestions?: readonly string[] | undefined;
  /** The cell can be edited. Change the row with what was typed; what the handler throws stands at the cell. */
  readonly onEdit?: ((row: Row, typed: string) => Handled) | undefined;
}

/**
 * Numbers stand at the right. An edited cell gives a number, or `undefined` when it was emptied, which `required` refuses;
 * so is what is no number, or out of `min` and `max`.
 */
export interface NumberColumn<Row> extends AnyColumn<Row>, NumberRange {
  readonly kind: "number";
  readonly required?: false | undefined;
  readonly onEdit?: ((row: Row, typed: number | undefined) => Handled) | undefined;
}

export interface RequiredNumberColumn<Row> extends AnyColumn<Row>, NumberRange {
  readonly kind: "number";
  readonly required: true;
  readonly onEdit?: ((row: Row, typed: number) => Handled) | undefined;
}

export type Column<Row> = TextColumn<Row> | NumberColumn<Row> | RequiredNumberColumn<Row>;

export interface EmptyTable {
  readonly title: string;
  readonly text?: string | undefined;
  readonly actions?: Parts<Part<"button">> | undefined;
}

export interface TableOptions<Row> extends PartOptions {
  /** Says which row is which, and never changes for a row: an id, the `key` of a file, not its place. */
  readonly rowKey: (row: Row) => string | number;
  readonly columns: readonly Column<Row>[];
  /** Whether a row is selected; `undefined` for a row that cannot be. */
  readonly selected?: ((row: Row) => boolean | "some" | undefined) | undefined;
  readonly onSelect?: ((rows: readonly Row[], selected: boolean) => Handled) | undefined;
  /**
   * `ticks` (without it): rows have a box, for what a job is to take. `rows`: they are selected as in a file list, for the next
   * command. `selected` and `onSelect` are the same for both.
   */
  readonly selection?: "ticks" | "rows" | undefined;
  /** Buttons for the selected rows, in the menu of the rows (a right click, the menu key). */
  readonly menu?: Parts<Part<"button">> | undefined;
  /**
   * After cells were edited, once for all that one step of the user changed (many when they pasted): the place to save them, or to
   * keep them as one step to undo. Without those whose `onEdit` threw.
   */
  readonly onEdited?: ((rows: readonly Row[]) => Handled) | undefined;
  /** Enter, a double-click or a tap on a row. */
  readonly onOpen?: ((row: Row) => Handled) | undefined;
  /** Whether a row opens; without it all do. */
  readonly opens?: ((row: Row) => boolean) | undefined;
  /** Buttons for one row. */
  readonly actions?: ((row: Row) => readonly (ButtonPart | Nothing)[]) | undefined;
  readonly picture?: ((row: Row) => ScreenPicture | undefined) | undefined;
  /** A row with a larger level lies below the last one with a smaller, as in a tree. */
  readonly level?: ((row: Row) => number) | undefined;
  /** Whether what lies below a row is folded; `undefined` when nothing does. Leave the folded rows out of `rows`. */
  readonly collapsed?: ((row: Row) => boolean | undefined) | undefined;
  readonly onCollapse?: ((row: Row, collapsed: boolean) => Handled) | undefined;
  /** The key of the row to go to. It counts when it becomes another one; otherwise the user moves the cursor. */
  readonly cursor?: string | number | undefined;
  /** The cursor moved to a row. */
  readonly onCursor?: ((row: Row) => Handled) | undefined;
  /** The room for `picture`, kept while one loads and where there is none. */
  readonly pictures?: ScreenPictureShape | undefined;
  /** Shown when there are no rows. */
  readonly empty?: string | EmptyTable | undefined;
}

/** Rows with a heading above them. */
export interface RowGroup<Row> {
  /** Which group it is; never changes for it. */
  readonly key: string | number;
  readonly title: string;
  /** After the title, such as how many there are. */
  readonly info?: string | undefined;
  /** All rows of the group, also while it is folded. */
  readonly rows: readonly Row[];
  /** Whether it is folded; without it the group does not fold. */
  readonly collapsed?: boolean | undefined;
  readonly onCollapse?: ((collapsed: boolean) => Handled) | undefined;
  /** Buttons for the group. */
  readonly actions?: readonly (ButtonPart | Nothing)[] | undefined;
}

/** The rows of a table: one list, or groups below each other. */
export type Rows<Row> = readonly Row[] | { readonly groups: readonly RowGroup<Row>[] };
