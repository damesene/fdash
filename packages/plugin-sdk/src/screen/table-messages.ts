import type { ScreenMessage } from "@fdash-app/contracts";
import { type ButtonPart, inRow } from "./button.ts";
import { isPromise, ScreenChangedError } from "./handler-runs.ts";
import { toNumber } from "./numbers.ts";
import type { AtCell, Describer, Handled, Nothing } from "./part.ts";
import { allRows, columnKey, type Line } from "./table-lines.ts";
import type { Column, Rows, TableOptions } from "./table-options.ts";

type MessageOf<T extends ScreenMessage["type"]> = Extract<ScreenMessage, { type: T }>;

/** A table as it was described, for the messages about it. */
export interface DescribedTable<Row> {
  readonly rows: Rows<Row>;
  readonly lines: readonly Line<Row>[];
  readonly options: TableOptions<Row>;
  readonly find: (key: string) => Line<Row> | undefined;
}

/** Typed or pressed for something that is gone: that is said, not passed over. */
const needed = <T>(value: T | undefined, typed?: string): T => {
  if (value === undefined) throw new ScreenChangedError(typed);
  return value;
};

/** Hands what happened to the rows of the author. */
export function listenToTable<Row>(id: string, to: Describer, table: DescribedTable<Row>): void {
  const { options, find } = table;
  const { onSelect, onOpen, onCollapse, onCursor, columns } = options;
  /** A row that is gone by now is passed over. */
  const on = (key: string, run: (row: Row) => Handled) => {
    const line = find(key);
    return line === undefined || line.group !== undefined ? undefined : run(line.row);
  };
  if (onOpen !== undefined) to.listen(id, "open", ({ row }) => on(row, onOpen));
  if (onCursor !== undefined) to.listen(id, "cursor", ({ row }) => on(row, onCursor));
  to.listen(id, "collapse", ({ row, collapsed }) => {
    const group = find(row)?.group;
    if (group !== undefined) return group.onCollapse?.(collapsed);
    return on(row, (one) => onCollapse?.(one, collapsed));
  });
  to.listen(id, "press", ({ row = "", action }) => {
    const button = buttonsOf(needed(find(row)), options).find(({ name }) => name === action)?.button;
    if (needed(button).says.disabled) throw new ScreenChangedError();
    return needed(button).onPress();
  });
  if (onSelect !== undefined) to.listen(id, "select", (message) => select(message, table, onSelect));
  if (!columns.some(({ onEdit }) => onEdit !== undefined)) return;
  to.listen(id, "edit", ({ row, column, value }) => {
    const known = columns.find((each) => columnKey(each) === column);
    const { row: one } = needed(find(row), value);
    if (known === undefined || one === undefined || !canEdit(known, one)) throw new ScreenChangedError(value);
    return after(edit(known, one, value), () => options.onEdited?.([one]));
  });
  to.listen(id, "paste", (message, atCell) => paste(message, table, atCell));
}

function select<Row>(
  message: MessageOf<"select">,
  { rows, lines, options, find }: DescribedTable<Row>,
  onSelect: (rows: readonly Row[], selected: boolean) => Handled,
): Handled {
  const { row, to, selected, only } = message;
  const { selected: isSelected } = options;
  const able = (some: readonly Row[]) => some.filter((one) => isSelected?.(one) !== undefined);
  const chosen = able(row === undefined ? allRows(rows) : rowsFrom(row, to, lines, find));
  const kept = new Set(chosen);
  const others =
    only === true ? allRows(rows).filter((one) => !kept.has(one) && isSelected?.(one) === true) : [];
  const calls = [
    others.length === 0 ? undefined : onSelect(others, false),
    chosen.length === 0 ? undefined : onSelect(chosen, selected),
  ].filter((handled) => isPromise(handled));
  return calls.length === 0 ? undefined : Promise.all(calls);
}

/** The rows from one line to another; a heading by itself, or a folded one, stands for the rows of its group. */
function rowsFrom<Row>(
  row: string,
  to: string | undefined,
  lines: readonly Line<Row>[],
  find: DescribedTable<Row>["find"],
): readonly Row[] {
  if (to === undefined) {
    const line = find(row);
    return line === undefined ? [] : (line.group?.rows ?? [line.row as Row]);
  }
  const [a, b] = [row, to].map((key) => lines.findIndex((line) => line.key === key)) as [number, number];
  if (a < 0 || b < 0) return [];
  return lines
    .slice(Math.min(a, b), Math.max(a, b) + 1)
    .flatMap((line) =>
      line.group === undefined ? [line.row] : line.group.collapsed === true ? line.group.rows : [],
    );
}

function paste<Row>(
  message: MessageOf<"paste">,
  { rows, lines, options, find }: DescribedTable<Row>,
  atCell: AtCell,
): Handled {
  const { columns, rowKey, selected, onEdited } = options;
  const first = needed(find(message.row));
  const own = message.columns.map((key) => columns.find((one) => columnKey(one) === key));
  const [line = []] = message.lines;
  const pairs: readonly (readonly [Row, readonly string[]])[] = message.everySelected
    ? allRows(rows)
        .filter((row) => selected?.(row) === true)
        .map((row) => [row, line])
    : lines
        .slice(lines.indexOf(first))
        .flatMap(({ row }) => (row === undefined ? [] : [row]))
        .slice(0, message.lines.length)
        .map((row, at) => [row, message.lines[at] ?? []]);
  const edited = new Set<Row>();
  const working: PromiseLike<unknown>[] = [];
  for (const [row, texts] of pairs)
    for (const [at, text] of texts.entries()) {
      const column = own[at];
      if (column === undefined || !canEdit(column, row)) continue;
      atCell(String(rowKey(row)), columnKey(column), () => {
        const handled = after(edit(column, row, text), () => void edited.add(row));
        if (isPromise(handled)) working.push(handled.then(undefined, () => undefined));
        return handled;
      });
    }
  const done = () => {
    const rowsDone = pairs.flatMap(([row]) => (edited.has(row) ? [row] : []));
    return rowsDone.length === 0 ? undefined : onEdited?.(rowsDone);
  };
  return working.length === 0 ? done() : Promise.all(working).then(done);
}

export const canEdit = <Row>({ onEdit, editable }: Column<Row>, row: Row): boolean =>
  onEdit !== undefined && editable?.(row) !== false;

function edit<Row>(column: Column<Row>, row: Row, typed: string): Handled {
  if (column.kind !== "number") return column.onEdit?.(row, typed);
  // The type of the column says which numbers it takes.
  const onEdit = column.onEdit as ((row: Row, typed: number | undefined) => Handled) | undefined;
  return toNumber(typed, column, (number) => onEdit?.(row, number));
}

const after = (handled: Handled, then: () => Handled): Handled =>
  isPromise(handled) ? handled.then(then) : then();

/** The buttons of a line with the names they have in it. */
export const buttonsOf = <Row>(
  line: Line<Row>,
  { actions }: TableOptions<Row>,
): readonly { readonly name: string; readonly button: ButtonPart[typeof inRow] }[] => {
  const parts: readonly (ButtonPart | Nothing)[] =
    (line.group === undefined ? actions?.(line.row) : line.group.actions) ?? [];
  return parts.flatMap((part) => {
    if (!part) return [];
    const button = part[inRow];
    return [{ name: part.key ?? button.says.label, button }];
  });
};
