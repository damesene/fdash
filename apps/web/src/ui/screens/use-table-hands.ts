import type { ScreenElementOf, ScreenRow } from "@fdash-app/contracts";
import type { MenuAnchor, RecordEditor } from "@fdash-app/ui-kit";
import { TableHands, type TableRoom } from "@fdash-app/web-core";
import { type KeyboardEvent, useEffect, useReducer, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { draftProblemText } from "../../features/screens/draft-problem.ts";
import { useScreenInput } from "../../features/screens/screens-context.ts";
import { useDrawing } from "./drawing.ts";

/** Hands the keys and clicks of a table to web-core (`TableHands`), which knows what they do. */
export function useTableHands(options: {
  readonly table: ScreenElementOf<"table">;
  readonly rows: ReadonlyMap<number, ScreenRow>;
  readonly room: TableRoom;
  /** Where the menu of a row opens when a key asked for it. */
  readonly anchorOf: (index: number) => MenuAnchor | null;
  readonly onMenu: (row: ScreenRow, anchor: MenuAnchor) => void;
}) {
  const { table, rows, room } = options;
  const { t } = useTranslation();
  const { view, session } = useDrawing();
  const input = useScreenInput();
  const [, drawAgain] = useReducer((times: number) => times + 1, 0);
  const latest = useRef({ view, room, input });
  latest.current = { view, room, input };
  const [hands] = useState(
    () =>
      new TableHands(
        table.id,
        // While one step leads to the next the session knows more than what is drawn.
        () => {
          const now = session();
          return { ...latest.current, view: now?.view ?? latest.current.view, session: now };
        },
        drawAgain,
      ),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: only rows that came change anything.
  useEffect(() => hands.rowsChanged(), [hands, rows]);
  useEffect(() => () => hands.leave(), [hands]);

  const openMenu = (index: number, anchor: MenuAnchor | null) => {
    const row = anchor === null ? undefined : hands.menuAt(index);
    if (row !== undefined && anchor !== null) options.onMenu(row, anchor);
  };
  const { cursor, editor: edited } = hands;
  const column = edited && table.columns[edited.column];
  const problem = edited?.problem && draftProblemText(t, edited.problem);
  const editor: RecordEditor | undefined = edited &&
    column && {
      index: edited.index,
      row: edited.row,
      column: column.key,
      label: column.title,
      value: edited.value,
      selectsAll: edited.selectsAll,
      numeric: column.kind === "number",
      ...(column.suggestions === undefined ? {} : { suggestions: column.suggestions }),
      ...(problem === undefined ? {} : { problem }),
      onChange: (value) => hands.type(value),
      onEnd: (how) => hands.endEdit(how),
    };
  return {
    hands,
    cursor: { index: cursor.at, column: cursor.column, asked: hands.cursorAsked },
    editor,
    openMenu,
    onKey: (event: KeyboardEvent, pageRows: number) => {
      if (event.altKey) return;
      const { key, shiftKey: shift } = event;
      const taken = hands.key({ key, ctrl: event.ctrlKey || event.metaKey, shift }, pageRows);
      if (taken === undefined) return;
      event.stopPropagation();
      if (taken.is === "mine") event.preventDefault();
      if (taken.menuAt !== undefined) openMenu(taken.menuAt, options.anchorOf(taken.menuAt));
    },
  };
}
