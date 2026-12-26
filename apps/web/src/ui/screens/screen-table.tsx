import type { ScreenElementOf, ScreenRow } from "@fdash-app/contracts";
import { cn, type MenuAnchor, RecordTable, useWidthInRem } from "@fdash-app/ui-kit";
import { elementOf, tableRoom } from "@fdash-app/web-core";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { placeId, useListPlaces } from "../../features/panel/list-places-context.tsx";
import { draftProblemText } from "../../features/screens/draft-problem.ts";
import { type Drawn, useDrawing } from "./drawing.ts";
import { ScreenButton } from "./screen-buttons.tsx";
import { TableMenu } from "./table-menu.tsx";
import { problemsOf, recordColumns, recordParts, recordRow } from "./table-rows.ts";
import { useTableHands } from "./use-table-hands.ts";

type Table = ScreenElementOf<"table">;
const NO_PLACES = { get: () => undefined, set: () => undefined };
const NO_ROWS: ReadonlyMap<number, ScreenRow> = new Map();
/** A table among other parts shows all of its rows, up to so many. */
const MOST_AMONG_OTHERS = 20;

/** A table of the plugin's rows; what keys and clicks do is in web-core (`TableHands`). */
export function ScreenTable({ element, fills }: Drawn<Table> & { readonly fills: boolean }) {
  const { t } = useTranslation();
  const { tabId, view, session, picture } = useDrawing();
  const { id, rowCount, sort } = element;
  const box = useRef<HTMLDivElement>(null);
  const width = useWidthInRem(box);
  const places = useListPlaces() ?? NO_PLACES;
  const [menu, setMenu] = useState<{ readonly row: ScreenRow; readonly anchor: MenuAnchor } | null>(null);

  const rows = view.screen.rows.get(id) ?? NO_ROWS;
  const parts = recordParts(element, rows.values());
  const { ticks, actions, pictures } = parts;
  const room = tableRoom(element.columns, width, { ticks, actions, pictures: pictures !== undefined });
  const { hands, cursor, editor, onKey, openMenu } = useTableHands({
    table: element,
    rows,
    room,
    anchorOf: (index) => box.current?.querySelector(`[aria-rowindex="${index + 2}"]`) ?? null,
    onMenu: (row, anchor) => setMenu({ row, anchor }),
  });
  const drawing = {
    table: element,
    drafts: view.drafts,
    picture,
    problemText: (problem: Parameters<typeof draftProblemText>[1]) => draftProblemText(t, problem),
  };
  const onVisibleRange = useCallback(
    (first: number, end: number) => session()?.showRows(id, first, end),
    [session, id],
  );

  const isEmpty = rowCount === 0 && element.empty !== undefined;
  return (
    <div
      ref={box}
      className={cn("min-w-0 border-border", fills ? "min-h-0 flex-1 border-t" : "rounded-sm border")}
    >
      {isEmpty ? (
        <EmptyTable element={element} />
      ) : (
        <RecordTable
          label={element.label}
          columns={recordColumns(element, room)}
          rowCount={rowCount}
          rowAt={(index) => {
            const row = rows.get(index);
            return row === undefined ? undefined : recordRow(row, drawing);
          }}
          parts={parts}
          selectsRows={element.selection === "rows"}
          tall={view.tables.get(id)?.isTall === true}
          mostRows={fills ? undefined : MOST_AMONG_OTHERS}
          cursor={cursor}
          sort={
            sort === undefined ? undefined : { column: sort.column, dir: sort.descending ? "desc" : "asc" }
          }
          strings={{
            tick: t("screens.tick"),
            collapse: t("screens.collapse"),
            expand: t("screens.expand"),
            actions: t("screens.rowActions"),
            was: (text) => t("screens.was", { text }),
          }}
          editor={editor}
          // Rows in another order are others: the cursor comes into view.
          place={{ id: placeId(tabId, id), content: sortedAs(element), places }}
          focusToken={0}
          onSort={(key) =>
            session()?.act({
              type: "sort",
              id,
              column: key,
              descending: sort?.column === key && !sort.descending,
            })
          }
          onKey={onKey}
          onPress={(index, column, keys) => hands.press(index, column, keys)}
          onOpen={(index, column) => hands.open(index, column)}
          onTick={(index, isRange) => hands.tick(index, isRange)}
          onFold={(index) => hands.fold(index, rows.get(index)?.collapsed !== true)}
          onMenu={openMenu}
          onCopy={() => hands.copy()}
          onPaste={(text) => hands.paste(text)}
          onVisibleRange={onVisibleRange}
        />
      )}
      <CellProblem table={element} row={rows.get(cursor.index)} column={cursor.column} />
      {menu === null ? null : <TableMenu table={element} {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

const sortedAs = ({ id, sort }: Table) =>
  sort === undefined ? id : `${id} ${sort.column}${sort.descending ? " descending" : ""}`;

/** What is wrong with the cell under the cursor, or with its row, for who has no pointer to rest on it and for who hears it. */
function CellProblem(props: {
  readonly table: Table;
  readonly row: ScreenRow | undefined;
  readonly column: string | undefined;
}) {
  const { table, row, column } = props;
  const { t } = useTranslation();
  const { view } = useDrawing();
  const [wrong] = row === undefined ? [] : problemsOf(row, { table, drafts: view.drafts }, column);
  return (
    <p role="status" aria-label={t("screens.cellProblem")} className="m-0 text-meta text-danger">
      {wrong === undefined ? null : (
        <span className="block px-2 py-1">
          {wrong.title}:{" "}
          {typeof wrong.problem === "string" ? wrong.problem : draftProblemText(t, wrong.problem)}
        </span>
      )}
    </p>
  );
}

function EmptyTable({ element: { empty } }: Drawn<Table>) {
  const { view } = useDrawing();
  if (empty === undefined) return null;
  const { title, text, children = [] } = typeof empty === "string" ? { title: empty } : empty;
  const buttons = children.flatMap((id) => elementOf(view.screen, id, "button") ?? []);
  return (
    <div className="grid h-full place-content-center justify-items-center gap-2 p-4 text-center">
      <span className={cn(typeof empty === "string" ? "text-muted-fg" : "font-semibold")}>{title}</span>
      {text === undefined ? null : (
        <span className="max-w-(--fd-prose-width) whitespace-pre-line text-muted-fg">{text}</span>
      )}
      {buttons.length === 0 ? null : (
        <span className="flex flex-wrap justify-center gap-2">
          {buttons.map((button) => (
            <ScreenButton key={button.id} element={button} />
          ))}
        </span>
      )}
    </div>
  );
}
