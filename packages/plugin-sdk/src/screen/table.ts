import type { ScreenCell, ScreenColumn, ScreenRow } from "@fdash-app/contracts";
import { type Describer, describe, keyed, keyOf, type Part } from "./part.ts";
import { columnKey, groupSelected, type Line, linesOf, shownIn } from "./table-lines.ts";
import { buttonsOf, canEdit, listenToTable } from "./table-messages.ts";
import type { Cell, Column, EmptyTable, Rows, TableOptions } from "./table-options.ts";
import { defined, flag } from "./wire.ts";

/** Rows of the author's own type, or groups of them. Only those in view are asked for their cells, so there may be many thousands. */
export const table = <Row>(label: string, rows: Rows<Row>, options: TableOptions<Row>): Part<"table"> => ({
  type: "table",
  ...keyed(options),
  [describe]: (id, to) => {
    const { columns, empty, menu, selection } = options;
    const sort = to.sort(id);
    const lines = linesOf(rows, sort, options, to.sorter(id));
    const { from, count } = to.window(id);
    const own = defined({
      selection: selection === "rows" ? selection : undefined,
      menu: menu && to.children(`${id}.menu`, menu),
      sort,
      empty: emptyOf(empty, id, to),
      followsCursor: flag(options.onCursor !== undefined),
      pictures: options.pictures,
      cursor: cursorOf(options, lines),
    });
    to.add({ type: "table", id, label, columns: columns.map(columnOf), rowCount: lines.length, ...own });
    noTwice(label, "columns", columns.map(columnKey));
    noTwice(
      label,
      "rows",
      lines.map(({ key }) => key),
    );
    const inView = lines.slice(from, from + count);
    to.rows(
      id,
      from,
      inView.map((line) => lineOf(line, id, options, to)),
    );
    const find = (key: string) => {
      const isIt = (line: Line<Row>) => line.key === key;
      return inView.find(isIt) ?? lines.find(isIt);
    };
    listenToTable(id, to, { rows, lines, options, find });
  },
});

function emptyOf(empty: string | EmptyTable | undefined, id: string, to: Describer) {
  if (typeof empty !== "object") return empty;
  const { title, text, actions } = empty;
  return { title, ...defined({ text, children: actions && to.children(id, actions) }) };
}

/** Where the plugin puts the cursor; a row that is not there moves nothing. */
function cursorOf<Row>({ cursor }: TableOptions<Row>, lines: readonly Line<Row>[]) {
  if (cursor === undefined) return undefined;
  const row = keyOf(cursor);
  const at = lines.findIndex(({ key }) => key === row);
  return at < 0 ? undefined : { row, at };
}

/** What has the same key could not be told apart. */
function noTwice(label: string, what: string, keys: readonly string[]): void {
  const known = new Set<string>();
  for (const key of keys) {
    if (known.has(key))
      throw new Error(
        `Two ${what} of the table '${label}' have the key '${key}'; give each a \`key\` of its own`,
      );
    known.add(key);
  }
}

function lineOf<Row>(line: Line<Row>, id: string, options: TableOptions<Row>, to: Describer): ScreenRow {
  const { key, row, group } = line;
  const own = buttonsOf(line, options);
  if (own.length > 1)
    noTwice(
      id,
      "buttons of a row",
      own.map(({ name }) => name),
    );
  const actions =
    own.length === 0
      ? undefined
      : own.map(({ name, button }) => ({ id: name, ...button.says, ...to.pressState(name, id, key, name) }));
  if (group !== undefined) {
    const { title, info, collapsed } = group;
    const selected = groupSelected(group, options);
    const heading = { text: title, ...defined({ info }) };
    return { key, cells: [heading], heading: true, ...defined({ selected, collapsed, actions }) };
  }
  return {
    key,
    cells: options.columns.map((column) => {
      const cell = column.value(row);
      const name = columnKey(column);
      const isFixed = column.onEdit !== undefined && !canEdit(column, row);
      return cellOf(cell, isFixed, to.refusal(name, String(shownIn(cell)), id, key, name));
    }),
    ...defined({
      picture: options.picture?.(row),
      selected: options.selected?.(row),
      level: options.level?.(row),
      collapsed: options.collapsed?.(row),
      opens: flag(options.onOpen !== undefined && options.opens?.(row) !== false),
      actions,
    }),
  };
}

/** `refused`: why the last edit of the cell did not count. */
function cellOf(cell: Cell, isFixed: boolean, refused: string | undefined): string | ScreenCell {
  const said = typeof cell === "object" && cell !== null ? cell : undefined;
  if (said === undefined && !isFixed && refused === undefined) return String(shownIn(cell));
  return {
    text: String(shownIn(cell)),
    ...defined({
      info: said?.info,
      tone: said?.tone,
      was: said?.was,
      error: refused ?? said?.error,
      refused: flag(refused !== undefined),
      readOnly: flag(isFixed),
    }),
  };
}

function columnOf<Row>(column: Column<Row>): ScreenColumn {
  const { title, kind, onEdit, sort, width, narrow } = column;
  const own =
    column.kind === "number"
      ? { min: column.min, max: column.max, required: flag(column.required) }
      : { suggestions: column.suggestions && [...column.suggestions] };
  return {
    key: columnKey(column),
    title,
    ...defined({
      kind,
      ...own,
      editable: flag(onEdit !== undefined),
      sortable: flag(sort !== undefined),
      width,
      narrow,
    }),
  };
}
