import type {
  ScreenElement,
  ScreenElementOf,
  ScreenElementType,
  ScreenRow,
  ScreenUpdate,
} from "@fdash-app/contracts";

/** Which rows of a table the plugin was asked for, by the message with this number. */
export interface RowWindow {
  readonly from: number;
  readonly count: number;
  readonly n: number;
}

/** A described screen as it is known now (ADR-0050). Every update makes a new one; what did not change stays the same object. */
export interface ScreenDescription {
  /** The last update it knows of; 0 before the first. */
  readonly version: number;
  readonly elements: ReadonlyMap<string, ScreenElement>;
  /** Of each table the rows that are known, by their place. */
  readonly rows: ReadonlyMap<string, ReadonlyMap<number, ScreenRow>>;
}

export const NOTHING_DESCRIBED: ScreenDescription = { version: 0, elements: new Map(), rows: new Map() };

/** Whether an update is the next one, or describes everything anew; otherwise one before it was lost. */
export const follows = (known: ScreenDescription, update: ScreenUpdate): boolean =>
  update.whole === true || update.version === known.version + 1;

/** What is known after an update that {@link follows}. */
export function withUpdate(
  known: ScreenDescription,
  update: ScreenUpdate,
  windows: ReadonlyMap<string, RowWindow>,
): ScreenDescription {
  const before = update.whole === true ? NOTHING_DESCRIBED : known;
  const { version } = update;
  const elements = changedElements(before.elements, update);
  const rows = new Map<string, ReadonlyMap<number, ScreenRow>>();
  for (const element of elements.values()) {
    if (element.type !== "table") continue;
    const old = before.rows.get(element.id) ?? new Map<number, ScreenRow>();
    const told = (update.rows ?? []).filter(({ table }) => table === element.id);
    rows.set(element.id, changedRows(old, told, element.rowCount, windowNow(element.id, update, windows)));
  }
  return { version, elements, rows };
}

function changedElements(
  before: ReadonlyMap<string, ScreenElement>,
  { elements = [], removed = [] }: ScreenUpdate,
): ReadonlyMap<string, ScreenElement> {
  if (elements.length === 0 && removed.length === 0) return before;
  const after = new Map(before);
  for (const element of elements) after.set(element.id, element);
  for (const id of removed) after.delete(id);
  return after;
}

/** The plugin tells of the rows in the window it knows alone, so what lies outside may be old. */
function windowNow(id: string, { answers }: ScreenUpdate, windows: ReadonlyMap<string, RowWindow>) {
  const window = windows.get(id);
  return window !== undefined && window.n <= answers ? window : undefined;
}

function changedRows(
  before: ReadonlyMap<number, ScreenRow>,
  told: NonNullable<ScreenUpdate["rows"]>,
  rowCount: number,
  window: RowWindow | undefined,
): ReadonlyMap<number, ScreenRow> {
  const from = window?.from ?? 0;
  const end = Math.min(rowCount, window === undefined ? rowCount : window.from + window.count);
  const stays = (at: number) => at >= from && at < end;
  if (told.length === 0 && [...before.keys()].every(stays)) return before;
  const after = new Map([...before].filter(([at]) => stays(at)));
  for (const { from: first, rows } of told)
    for (const [index, row] of rows.entries()) if (first + index < rowCount) after.set(first + index, row);
  return after;
}

/** The element with an id, when it is of this type. */
export function elementOf<T extends ScreenElementType>(
  { elements }: Pick<ScreenDescription, "elements">,
  id: string,
  type: T,
): ScreenElementOf<T> | undefined {
  const element = elements.get(id);
  return element?.type === type ? (element as ScreenElementOf<T>) : undefined;
}

/** The ids inside an element, in the order they are read. */
export function childrenOf(element: ScreenElement): readonly string[] {
  switch (element.type) {
    case "section":
      return [...(element.actions ?? []), ...element.children];
    case "split":
      return [...element.main, ...(element.details?.actions ?? []), ...(element.details?.children ?? [])];
    case "table":
      return [
        ...(element.menu ?? []),
        ...(typeof element.empty === "object" ? (element.empty.children ?? []) : []),
      ];
    case "screen":
    case "footer":
    case "toolbar":
    case "dialog":
      return element.children;
    case "banner":
      return element.children ?? [];
    case "text":
    case "progress":
    case "button":
    case "link":
    case "textField":
    case "checkbox":
    case "select":
    case "filter":
    case "cards":
    case "facts":
    case "image":
    case "snippets":
      return [];
  }
}

/** What is known of elements that are still the same ones. */
export function kept<T>(
  known: ReadonlyMap<string, T>,
  { elements }: ScreenDescription,
  before: ScreenDescription,
): ReadonlyMap<string, T> {
  const isSame = (now: ScreenElement | undefined, id: string) =>
    now !== undefined && now.type === before.elements.get(id)?.type;
  const after = [...known].filter(([id]) => isSame(elements.get(id), id));
  return after.length === known.size ? known : new Map(after);
}

/** What an element is called; empty for one without a label. */
export const labelOf = (element: ScreenElement | undefined): string =>
  element !== undefined && "label" in element ? element.label : "";
