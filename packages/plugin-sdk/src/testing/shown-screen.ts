import {
  SCREEN_LIMITS,
  SCREEN_ROOT,
  type ScreenElement,
  type ScreenElementOf,
  type ScreenRow,
  type ScreenUpdate,
} from "@fdash-app/contracts";
import type { Said } from "./test-session.ts";

type Key = string | number;
type Field = ScreenElementOf<"textField" | "checkbox" | "select" | "filter">;
const FIELDS: ReadonlySet<string> = new Set(["textField", "checkbox", "select", "filter"]);

/** What the user sees after some updates, found by its labels. */
export class ShownScreen {
  readonly #elements = new Map<string, ScreenElement>();
  readonly #rows = new Map<string, Map<number, ScreenRow>>();
  /** From the top down. */
  readonly #inOrder: readonly ScreenElement[];

  constructor(updates: readonly ScreenUpdate[]) {
    for (const { whole, elements = [], removed = [], rows = [] } of updates) {
      if (whole) this.#elements.clear();
      for (const element of elements) this.#elements.set(element.id, element);
      for (const id of removed) this.#elements.delete(id);
      for (const { table, from, rows: some } of rows) {
        const known = this.#rows.get(table) ?? new Map<number, ScreenRow>();
        for (const [at, row] of some.entries()) known.set(from + at, row);
        this.#rows.set(table, known);
      }
    }
    this.#inOrder = this.#below(SCREEN_ROOT);
  }

  #below(id: string): readonly ScreenElement[] {
    const element = this.#elements.get(id);
    return element === undefined ? [] : [element, ...idsIn(element).flatMap((one) => this.#below(one))];
  }

  texts(): string[] {
    return this.#inOrder.flatMap((element) => {
      const rows = element.type === "table" ? this.#rowsIn(element).flatMap(({ cells }) => cells) : [];
      const texts = [...textsOf(element), ...rows.flatMap((cell) => textsOf(cell))];
      return texts.filter((text) => text !== "");
    });
  }

  element<T extends ScreenElement["type"]>(type: T, label?: string): ScreenElementOf<T> {
    const found = this.#inOrder.filter(
      (one): one is ScreenElementOf<T> => one.type === type && (label === undefined || nameOf(one) === label),
    );
    return this.#only(
      found,
      label === undefined ? `a ${type}` : `a ${type} '${label}'`,
      (one) => one.type === type,
    );
  }

  field(label: string): Field {
    const isField = (one: ScreenElement): one is Field => FIELDS.has(one.type);
    const found = this.#inOrder.filter(isField).filter((one) => nameOf(one) === label);
    const field = this.#only(found, `a field '${label}'`, isField);
    if (field.disabled === true) throw new Error(`The field '${label}' is disabled`);
    return field;
  }

  press(label: string, row?: Key, table?: string): Said {
    if (row === undefined) {
      const button = this.element("button", label);
      if (button.disabled === true) throw new Error(`The button '${label}' is disabled`);
      return { type: "press", id: button.id };
    }
    const place = this.row(row, table);
    const { actions = [] } = place.described;
    const action = actions.find((one) => one.label === label);
    if (action === undefined)
      throw new Error(
        `The row '${row}' has no button '${label}', but ${list(actions.map((one) => one.label))}`,
      );
    if (action.disabled === true) throw new Error(`The button '${label}' of the row '${row}' is disabled`);
    return { type: "press", id: place.id, row: place.row, action: action.id };
  }

  edit(row: Key, column: string, value: string, table?: string): Said {
    const { id, row: key, described } = this.row(row, table);
    const { columns } = this.#table(table);
    const at = columns.findIndex((one) => one.key === column || one.title === column);
    const cell = described.cells[at];
    if (columns[at]?.editable !== true || (typeof cell === "object" && cell.readOnly === true))
      throw new Error(`The cell '${column}' of the row '${row}' cannot be edited`);
    return { type: "edit", id, row: key, column: columns[at].key, value };
  }

  /** A row, or a card. */
  open(row: Key, table?: string): Said {
    const card = this.#inOrder.find(
      (one) => one.type === "cards" && one.items.some(({ key }) => key === String(row)),
    );
    if (card !== undefined && table === undefined) return { type: "open", id: card.id, row: String(row) };
    const { id, row: key, described } = this.row(row, table);
    if (described.opens !== true) throw new Error(`The row '${row}' does not open`);
    return { type: "open", id, row: key };
  }

  rowsOf(label?: string): readonly ScreenRow[] {
    return this.#rowsIn(this.#table(label));
  }

  row(key: Key, table?: string) {
    const element = this.#table(table);
    const rows = this.#rowsIn(element);
    const described = rows.find((one) => one.key === String(key));
    if (described === undefined)
      throw new Error(
        `The table '${element.label}' has no row '${key}', but ${list(rows.map((one) => one.key))}`,
      );
    return { id: element.id, row: described.key, described };
  }

  /** What `dismiss` closes. */
  inFront(): string {
    const dialog = this.#inOrder.findLast(({ type }) => type === "dialog");
    const split = this.#inOrder.find((one) => one.type === "split" && one.details !== undefined);
    const front = dialog ?? split;
    if (front === undefined) throw new Error("Neither a dialog nor details are open");
    return front.id;
  }

  /** The rows that a user who scrolls would ask for. */
  missingRows(): readonly Said[] {
    return this.#inOrder.flatMap((element) => {
      if (element.type !== "table") return [];
      const count = Math.min(element.rowCount, SCREEN_LIMITS.rowsAtOnce);
      const known = this.#rowsIn(element).length;
      return known >= count ? [] : [{ type: "rows" as const, id: element.id, from: 0, count }];
    });
  }

  #table(label?: string): ScreenElementOf<"table"> {
    return this.element("table", label);
  }

  #rowsIn({ id, rowCount }: ScreenElementOf<"table">): readonly ScreenRow[] {
    const rows = [...(this.#rows.get(id) ?? [])].filter(([at]) => at < rowCount);
    return rows.sort(([a], [b]) => a - b).map(([, row]) => row);
  }

  #only<T extends ScreenElement>(
    found: readonly T[],
    what: string,
    isAlike: (one: ScreenElement) => boolean,
  ): T {
    const [first, second] = found;
    if (first !== undefined && second === undefined) return first;
    const there = list(this.#inOrder.filter(isAlike).map(nameOf));
    throw new Error(
      first === undefined
        ? `The screen has not ${what}, but ${there}`
        : `The screen has more than one of ${what}`,
    );
  }
}

const list = (names: readonly string[]) =>
  names.length === 0 ? "nothing of the kind" : names.map((name) => `'${name}'`).join(", ");

const nameOf = (element: ScreenElement): string =>
  "label" in element
    ? element.label
    : "title" in element
      ? element.title
      : "text" in element
        ? element.text
        : "";

/** The ids inside an element, in the order they are read. */
function idsIn(element: ScreenElement): readonly string[] {
  const {
    main = [],
    details,
    actions = [],
    children = [],
    menu = [],
    empty,
  } = element as {
    readonly main?: readonly string[];
    readonly details?: { readonly actions?: readonly string[]; readonly children: readonly string[] };
    readonly actions?: readonly string[];
    readonly children?: readonly string[];
    readonly menu?: readonly string[];
    readonly empty?: { readonly children?: readonly string[] } | string;
  };
  const inEmpty = typeof empty === "object" ? (empty.children ?? []) : [];
  return [
    ...main,
    ...(details?.actions ?? []),
    ...(details?.children ?? []),
    ...actions,
    ...children,
    ...menu,
    ...inEmpty,
  ];
}

/** What is written in a value, wherever it stands in it. */
const TEXTS = ["label", "title", "subtitle", "name", "text", "value", "was", "info", "error"];
function textsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsOf);
  if (typeof value !== "object" || value === null) return [];
  const own = Object.entries(value);
  const texts = TEXTS.flatMap((key) => own.filter(([name, one]) => name === key && typeof one === "string"));
  const inside = own.filter(([name]) =>
    ["columns", "options", "items", "facts", "details", "empty"].includes(name),
  );
  return [...texts.map(([, one]) => String(one)), ...inside.flatMap(([, one]) => textsOf(one))];
}
