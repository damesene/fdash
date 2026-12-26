import type { ScreenElementOf, ScreenRow } from "@fdash-app/contracts";
import type { MenuAnchor } from "@fdash-app/ui-kit";
import {
  afterEdit,
  canEdit,
  cellKey,
  hasCellCursor,
  pastedCells,
  rowClick,
  type TableShape,
  type TableStep,
  tableStep,
} from "@fdash-app/web-core";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useScreenMouse } from "../../features/screens/screens-context.ts";
import { useDrawing } from "./drawing.ts";
import { cellOf } from "./table-rows.ts";
import { useCellEditor } from "./use-cell-editor.ts";

type Table = ScreenElementOf<"table">;
type Keys = { readonly ctrl: boolean; readonly shift: boolean };

/**
 * What keys and clicks do in a table, as web-core says (`tableStep`, `rowClick`). The cursor moves at once; the plugin hears of it
 * after.
 */
export function useTableSteps(options: {
  readonly table: Table;
  readonly rows: ReadonlyMap<number, ScreenRow>;
  readonly isNarrow: boolean;
  /** Where the menu of a row opens when a key asked for it. */
  readonly anchorOf: (index: number) => MenuAnchor | null;
  readonly onMenu: (row: ScreenRow, anchor: MenuAnchor) => void;
}) {
  const { table, rows, isNarrow } = options;
  const { id, columns, rowCount } = table;
  const { t } = useTranslation();
  const { view, session } = useDrawing();
  const mouse = useScreenMouse();
  const [column, setColumn] = useState(0);
  /** The row a range begins at: where the cursor was placed or a row was selected last. */
  const from = useRef<string | undefined>(undefined);
  /** A range up to a row that is not known yet; it is selected once the row comes. */
  const awaited = useRef<number | undefined>(undefined);
  const selectsRows = table.selection === "rows";
  const at = view.tables.get(id)?.cursor.at ?? 0;

  const shapeAt = (index: number, pageRows = 1): TableShape => ({
    rowCount,
    // Below the first column nothing is edited; the details are for that.
    columns: isNarrow ? columns.map((one, i) => (i > 0 && one.narrow ? { key: one.key } : one)) : columns,
    pageRows,
    cursor: { at: index, column },
    row: rows.get(index),
    selectsRows,
    hasSelected: [...rows.values()].some(({ selected }) => selected === true || selected === "some"),
  });

  const { editor, start } = useCellEditor({
    t,
    table,
    drafts: view.drafts,
    session,
    onEnd: (how) => place(afterEdit(how, shapeAt(at))),
  });

  const moveTo = (to: { readonly at: number; readonly column: number }) => {
    setColumn(to.column);
    session()?.cursorTo(id, to.at);
  };
  /** Moves, and a range begins here. */
  const place = (to: { readonly at: number; readonly column: number }) => {
    from.current = rows.get(to.at)?.key;
    awaited.current = undefined;
    moveTo(to);
  };
  const selectTo = (index: number) => {
    const row = rows.get(index);
    from.current ??= rows.get(at)?.key;
    awaited.current = row === undefined ? index : undefined;
    if (row === undefined || from.current === undefined) return;
    session()?.act({ type: "select", id, row: from.current, to: row.key, selected: true, only: true });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only rows that came can end the wait.
  useEffect(() => {
    if (awaited.current !== undefined && rows.has(awaited.current)) selectTo(awaited.current);
  }, [rows]);

  /** `isRange`: with every row since the last one, as they were all ticked. */
  const tick = (index: number, isRange = false) => {
    const row = rows.get(index);
    if (row === undefined) return;
    const begin = isRange ? from.current : undefined;
    from.current = row.key;
    const range = begin === undefined ? { row: row.key } : { row: begin, to: row.key };
    session()?.act({ type: "select", id, ...range, selected: row.selected !== true });
  };
  const fold = (index: number, collapsed: boolean) => {
    const row = rows.get(index);
    if (row !== undefined) session()?.act({ type: "collapse", id, row: row.key, collapsed });
  };
  const openMenu = (index: number, anchor: MenuAnchor | null) => {
    const row = rows.get(index);
    if (row === undefined || anchor === null) return;
    const isForSelected = table.menu !== undefined && row.selected !== undefined;
    if (!isForSelected && (row.actions ?? []).length === 0) return;
    // The menu is for the selected rows, so the row it was opened at has to be one of them.
    if (isForSelected && row.selected !== true)
      session()?.act({ type: "select", id, row: row.key, selected: true, only: true });
    place({ at: index, column });
    options.onMenu(row, anchor);
  };
  const textAt = (index: number): string | undefined => {
    const [row, key] = [rows.get(index), columns[column]?.key];
    if (row === undefined || key === undefined || row.heading === true) return undefined;
    const draft = view.drafts.get(cellKey({ table: id, row: row.key, column: key }));
    return draft === undefined ? cellOf(row, column).text : String(draft.value);
  };

  const take = (step: TableStep) => {
    const row = rows.get(at);
    if (step.do === "move") {
      if (step.extends !== true) return place(step);
      selectTo(step.at);
      return moveTo(step);
    }
    if (step.do === "all") return session()?.act({ type: "select", id, selected: step.selected });
    if (row === undefined) return;
    if (step.do === "open") session()?.act({ type: "open", id, row: row.key });
    else if (step.do === "tick") {
      tick(at);
      if (step.goesOn) moveTo({ at: Math.min(at + 1, rowCount - 1), column });
    } else if (step.do === "fold") fold(at, step.collapsed);
    else if (step.do === "edit") start(at, row, column, step.text);
    else if (step.do === "menu") openMenu(at, options.anchorOf(at));
    else if (step.do === "fill") {
      const [text, key] = [textAt(at), columns[column]?.key];
      if (text !== undefined && key !== undefined)
        session()?.act({
          type: "paste",
          id,
          row: row.key,
          columns: [key],
          lines: [[text]],
          everySelected: true,
        });
    }
  };

  /** The place of a column that was pressed; beside all of them the cursor stays in its own. */
  const placeOf = (key: string | undefined) => {
    const found = columns.findIndex((one) => one.key === key);
    return found < 0 ? column : found;
  };
  return {
    cursor: { index: at, column: hasCellCursor(shapeAt(at)) ? columns[column]?.key : undefined },
    editor,
    tick,
    fold,
    openMenu,
    onKey: (event: KeyboardEvent, pageRows: number) => {
      if (event.altKey) return;
      const { key, shiftKey: shift } = event;
      const step = tableStep({ key, ctrl: event.ctrlKey || event.metaKey, shift }, shapeAt(at, pageRows));
      if (step === undefined) return;
      event.stopPropagation();
      if (step.do === "clipboard") return;
      event.preventDefault();
      take(step);
    },
    onPress: (index: number, key: string | undefined, keys: Keys) => {
      const to = { at: index, column: placeOf(key) };
      const row = rows.get(index);
      const click = selectsRows && row?.selected !== undefined ? rowClick(mouse, keys) : "nothing";
      if (click === "range") {
        selectTo(index);
        moveTo(to);
        return;
      }
      if (click === "toggle") tick(index);
      else if (click === "only" && row !== undefined)
        session()?.act({ type: "select", id, row: row.key, selected: true, only: true });
      place(to);
    },
    onOpen: (index: number, key: string | undefined) => {
      const row = rows.get(index);
      if (row === undefined) return;
      const to = placeOf(key);
      const isEditable = canEdit({ ...shapeAt(index), cursor: { at: index, column: to } });
      if (isEditable && !(isNarrow && row.opens === true)) start(index, row, to);
      else if (row.opens === true) session()?.act({ type: "open", id, row: row.key });
      else if (row.heading === true && row.collapsed !== undefined) fold(index, !row.collapsed);
    },
    onCopy: () => textAt(at),
    onPaste: (text: string) => {
      const row = rows.get(at);
      const paste = row === undefined ? undefined : pastedCells(text, row, columns, column);
      if (paste !== undefined) session()?.act({ ...paste, id });
    },
  };
}
