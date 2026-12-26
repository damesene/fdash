import type { ScreenElementOf, ScreenRow } from "@fdash-app/contracts";
import type { RecordEditor } from "@fdash-app/ui-kit";
import { cellKey, type Draft, numberProblem, type ScreenSession } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useState } from "react";
import { draftProblemText } from "./draft-problem.ts";
import { cellOf } from "./table-rows.ts";

interface Edited {
  readonly index: number;
  readonly row: string;
  readonly column: number;
  readonly before: string;
  readonly value: string;
  readonly selectsAll: boolean;
}

/** The cell of a table that is edited now. The plugin hears of the text when the edit ends, and of nothing when it is given up. */
export function useCellEditor(options: {
  readonly t: TFunction;
  readonly table: ScreenElementOf<"table">;
  readonly drafts: ReadonlyMap<string, Draft>;
  readonly session: () => ScreenSession | undefined;
  /** The edit ended in this way; the cursor may go on. */
  readonly onEnd: (how: Parameters<RecordEditor["onEnd"]>[0]) => void;
}) {
  const { t, table, drafts, session } = options;
  const [edited, setEdited] = useState<Edited | undefined>(undefined);
  const start = (index: number, row: ScreenRow, column: number, typed?: string) => {
    const described = table.columns[column];
    if (described === undefined) return;
    const draft = drafts.get(cellKey({ table: table.id, row: row.key, column: described.key }));
    const before = draft === undefined ? cellOf(row, column).text : String(draft.value);
    setEdited({
      index,
      row: row.key,
      column,
      before,
      value: typed ?? before,
      selectsAll: typed === undefined,
    });
  };
  const column = edited === undefined ? undefined : table.columns[edited.column];
  if (edited === undefined || column === undefined) return { editor: undefined, start };
  const problem = numberProblem(column, edited.value);
  const editor: RecordEditor = {
    index: edited.index,
    column: column.key,
    label: column.title,
    value: edited.value,
    selectsAll: edited.selectsAll,
    numeric: column.kind === "number",
    ...(column.suggestions === undefined ? {} : { suggestions: column.suggestions }),
    ...(problem === undefined ? {} : { problem: draftProblemText(t, problem) }),
    onChange: (value) => setEdited({ ...edited, value }),
    onEnd: (how) => {
      setEdited(undefined);
      if (how !== "escape" && edited.value !== edited.before)
        session()?.edit({ table: table.id, row: edited.row, column: column.key }, edited.value);
      options.onEnd(how);
    },
  };
  return { editor, start };
}
