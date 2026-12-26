// biome-ignore-all lint/a11y/useSemanticElements: a grid that draws only the rows in view cannot be a `<table>`: its rows are positioned.
// biome-ignore-all lint/a11y/noStaticElementInteractions: its role is `grid` or `treegrid`, which the rule cannot see.
// biome-ignore-all lint/a11y/useAriaPropsSupportedByRole: as above.
// biome-ignore-all lint/a11y/useFocusableInteractive: the grid holds the focus and hears the keys; its rows and cells are named by `aria-activedescendant`.
import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { listMetrics, PICTURE_ROW_HEIGHT_PX } from "./density.ts";
import { focusIsFree } from "./focus-return.ts";
import { useKeyedFocus } from "./keyed-focus.ts";
import { type ListPlaceOptions, useListPlace } from "./list-place.ts";
import { type MenuAnchor, pointAnchor } from "./menu.tsx";
import { type RecordEditor, useRecordEditor } from "./record-editor.tsx";
import { RecordTableRow } from "./record-row.tsx";
import type { RecordColumn, RecordParts, RecordRow, RecordStrings } from "./record-types.ts";
import { useRowWindow } from "./row-window.ts";
import { useDensity, useInputDensity } from "./ui-root.tsx";

export type { RecordEditor } from "./record-editor.tsx";

export interface RecordTableProps {
  /** The accessible name. */
  readonly label: string;
  readonly columns: readonly RecordColumn[];
  readonly rowCount: number;
  /** `undefined` for a row that has not come yet: its place stays empty. */
  readonly rowAt: (index: number) => RecordRow | undefined;
  readonly parts: RecordParts;
  /** Rows are selected as in a file list; fingers get tick boxes all the same. */
  readonly selectsRows: boolean;
  /** Rows have a second line. */
  readonly tall: boolean;
  /** As high as its rows, up to so many; else it fills the place it stands in. */
  readonly mostRows?: number | undefined;
  /**
   * The row under the cursor, -1 for none, and the column where it moves from cell to cell. `asked` changes whenever a
   * key asks for the cursor: it comes into view then, also where it stays.
   */
  readonly cursor: { readonly index: number; readonly column: string | undefined; readonly asked: number };
  readonly sort: { readonly column: string; readonly dir: "asc" | "desc" } | undefined;
  readonly strings: RecordStrings;
  readonly editor: RecordEditor | undefined;
  readonly place: ListPlaceOptions;
  /** Changes whenever the table should take the focus; 0: not yet. */
  readonly focusToken: number;
  readonly onSort: (column: string) => void;
  /** A key pressed in the table; what it does is the app's matter. `pageRows`: how many rows are in view. */
  readonly onKey: (event: KeyboardEvent, pageRows: number) => void;
  readonly onPress: (
    index: number,
    column: string | undefined,
    keys: { readonly ctrl: boolean; readonly shift: boolean },
  ) => void;
  /** The text to copy from the cell under the cursor; `undefined`: nothing. */
  readonly onCopy: () => string | undefined;
  readonly onPaste: (text: string) => void;
  /** A double-click, or a tap on coarse input. */
  readonly onOpen: (index: number, column: string | undefined) => void;
  /** `range`: with everything since the last one. */
  readonly onTick: (index: number, range: boolean) => void;
  readonly onFold: (index: number) => void;
  readonly onMenu: (index: number, anchor: MenuAnchor) => void;
  /** The rows in view, from `first` up to `end`. */
  readonly onVisibleRange: (first: number, end: number) => void;
}

/**
 * A long table of records (the described screens of plugins, ADR-0050): a `grid` with sortable columns, ticks, rows that
 * fold and cells that are edited. It draws only the rows in view, by the same window as the file list, keeps the focus
 * on itself and names the row or cell under the cursor (`aria-activedescendant`). All rows are equally high.
 */
export function RecordTable(props: RecordTableProps) {
  const { columns, rowCount, rowAt, cursor, place, editor, strings } = props;
  const input = useInputDensity();
  const parts = { ...props.parts, ticks: props.parts.ticks && (!props.selectsRows || input === "coarse") };
  const metrics = listMetrics(input, useDensity());
  const hasBelow = columns.some(({ away }) => away === "below");
  const lineHeight = props.tall || hasBelow ? metrics.twoLineRowHeight : metrics.rowHeight;
  const rowHeight = parts.pictures === undefined ? lineHeight : PICTURE_ROW_HEIGHT_PX;
  const id = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRowWindow({ viewport, rowHeight, count: rowCount, cursorIndex: cursor.index });
  const { height, pageRows, offset, scroll } = list;
  useListPlace({
    scroll,
    place,
    loaded: rowCount > 0,
    rowIdAt: (index) => rowAt(index)?.id,
    cursorIndex: cursor.index,
    cursorAsked: cursor.asked,
    height,
    rowHeight,
  });
  const { onVisibleRange, focusToken } = props;
  const top = Math.floor(offset / rowHeight);
  useEffect(() => {
    if (height > 0) onVisibleRange(top, Math.min(rowCount, top + pageRows + 1));
  }, [top, pageRows, height, rowCount, onVisibleRange]);

  const lastToken = useRef(0);
  useEffect(() => {
    const element = viewport.current;
    if (element === null || focusToken === lastToken.current) return;
    const isFirst = lastToken.current === 0;
    lastToken.current = focusToken;
    if (!isFirst || focusIsFree(element)) element.focus({ preventScroll: true });
  }, [focusToken]);

  const shown = columns.filter(({ away }) => away === undefined);
  const rows = list.rendered.map((index) => [index, rowAt(index)] as const);
  const widths = useFitWidths(shown, columns, rows);
  const field = useRecordEditor(editor, viewport);
  const isTree = rows.some(([, row]) => row?.level !== undefined || row?.collapsed !== undefined);
  const keyed = useKeyedFocus();
  const rowId = (index: number) => `${id}-row-${index}`;
  const cursorRow = rowAt(cursor.index);
  const cursorAt = columns.findIndex((column) => column.id === cursor.column);
  const activeId =
    cursorRow === undefined
      ? undefined
      : cursorAt >= 0 && !cursorRow.heading
        ? `${rowId(cursor.index)}-${cursorAt}`
        : rowId(cursor.index);
  return (
    <div
      ref={viewport}
      role={isTree ? "treegrid" : "grid"}
      aria-label={props.label}
      aria-rowcount={rowCount + 1}
      aria-colcount={columns.length}
      aria-activedescendant={activeId}
      {...(props.parts.ticks ? { "aria-multiselectable": true } : {})}
      tabIndex={0}
      onScroll={list.onScroll}
      onScrollEnd={list.onScrollEnd}
      className={cn(
        "group/list relative min-h-0 min-w-0 overflow-x-hidden overflow-y-auto bg-list-bg outline-none",
        props.mostRows === undefined ? "h-full overscroll-y-contain" : "max-h-(--most-height)",
      )}
      style={{
        "--row-height": `${rowHeight}px`,
        // Half a row more says that there are others.
        "--most-height": `${((props.mostRows ?? 0) + 1.5) * rowHeight}px`,
        "--list-height": `${list.listHeight}px`,
        "--record-columns": template(shown, parts, widths),
        "--record-count": shown.length,
      }}
      {...keyed.props}
      onKeyDown={(event) => {
        keyed.props.onKeyDown();
        if (event.target === event.currentTarget) props.onKey(event, pageRows);
      }}
      onCopy={(event) => {
        const text = event.target === event.currentTarget ? props.onCopy() : undefined;
        if (text === undefined) return;
        event.preventDefault();
        event.clipboardData.setData("text/plain", text);
      }}
      onPaste={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        props.onPaste(event.clipboardData.getData("text/plain"));
      }}
      onContextMenu={(event) => {
        const row = event.target instanceof Element ? event.target.closest('[role="row"]') : null;
        const index = Number(row?.getAttribute("aria-rowindex")) - 2;
        if (row === null || index < 0) return;
        event.preventDefault();
        props.onMenu(index, pointAnchor(event.clientX, event.clientY));
      }}
    >
      <Header
        {...props}
        parts={parts}
        columns={shown}
        // One column that nothing sorts needs no title above it.
        isHidden={shown.length < columns.length && shown.length === 1 && shown[0]?.sortable !== true}
      />
      <div className={cn("relative h-(--list-height)", list.isScaled && "overflow-clip")}>
        {rows.map(([index, row]) =>
          row === undefined ? null : (
            <RecordTableRow
              key={row.id}
              id={rowId(index)}
              row={row}
              index={index}
              top={list.topOf(index)}
              columns={columns}
              belowFrom={Math.max(
                0,
                shown.findIndex((column) => column.numeric !== true),
              )}
              parts={parts}
              isTree={isTree}
              cursor={index === cursor.index ? "active" : "none"}
              cursorColumn={cursor.column}
              strings={strings}
              editor={
                editor?.index === index && field !== undefined ? { column: editor.column, field } : undefined
              }
              onPress={(event, column) => {
                viewport.current?.focus({ preventScroll: true });
                props.onPress(index, column, {
                  ctrl: event.ctrlKey || event.metaKey,
                  shift: event.shiftKey,
                });
                if (input === "coarse") props.onOpen(index, column);
              }}
              onOpen={(column) => {
                if (input === "fine") props.onOpen(index, column);
              }}
              onTick={(range) => props.onTick(index, range)}
              onFold={() => props.onFold(index)}
              onMenu={(anchor) => props.onMenu(index, anchor)}
            />
          ),
        )}
      </div>
    </div>
  );
}

function Header({
  columns,
  parts,
  sort,
  isHidden,
  onSort,
}: RecordTableProps & { readonly isHidden: boolean }): ReactNode {
  return (
    <div
      role="row"
      aria-rowindex={1}
      className={cn(
        "sticky top-0 z-10 grid grid-cols-(--record-columns) items-center border-b border-border bg-columns-bg pr-2 pl-1 text-muted-fg",
        isHidden && "sr-only",
      )}
    >
      {parts.ticks ? <span role="columnheader" /> : null}
      {columns.map(({ id, title, numeric, sortable }) => {
        const isSorted = sort?.column === id;
        const look = cn("min-w-0 truncate py-line-pad pr-2 pl-1", numeric === true && "text-right");
        return (
          <span
            key={id}
            role="columnheader"
            className="min-w-0"
            {...(isSorted ? { "aria-sort": sort.dir === "asc" ? "ascending" : "descending" } : {})}
          >
            {sortable === true ? (
              <Button
                variant="ghost"
                tabIndex={-1}
                onClick={() => onSort(id)}
                className={cn(
                  look,
                  "block h-auto min-h-0 w-full min-w-0 rounded-none border-0 text-left hover:bg-columns-hover-bg",
                  numeric === true && "text-right",
                  isSorted && "text-columns-sort-fg",
                )}
              >
                {title}
                {isSorted ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}
              </Button>
            ) : (
              <span className={cn(look, "block")}>{title}</span>
            )}
          </span>
        );
      })}
      {parts.actions ? <span role="columnheader" /> : null}
    </div>
  );
}

/** Letters a `fit` column may take before its texts are cut. */
const MOST_LETTERS = 28;

/** The most letters each `fit` column had to show so far: a column never gets narrower while one scrolls. */
function useFitWidths(
  shown: readonly RecordColumn[],
  columns: readonly RecordColumn[],
  rows: readonly (readonly [number, RecordRow | undefined])[],
): ReadonlyMap<string, number> {
  const known = useRef<ReadonlyMap<string, number>>(new Map());
  const next = new Map<string, number>();
  for (const column of shown) {
    if (column.width !== "fit") continue;
    const at = columns.indexOf(column);
    const texts = rows.map(([, row]) => (row === undefined || row.heading ? 0 : lettersOf(row, at)));
    const least = Math.max(known.current.get(column.id) ?? 0, column.title.length + 2);
    next.set(column.id, Math.min(MOST_LETTERS, Math.max(least, ...texts)));
  }
  useLayoutEffect(() => {
    known.current = next;
  });
  return next;
}

function lettersOf(row: RecordRow, at: number): number {
  const cell = row.cells[at];
  if (cell === undefined) return 0;
  const hasSign = cell.error !== undefined || (cell.tone !== undefined && cell.tone !== "quiet");
  const before = cell.was === undefined ? 0 : cell.was.length + 1;
  return Math.max(cell.text.length + before + (hasSign ? 3 : 0), cell.info?.length ?? 0);
}

/** What does not fit is taken from the `fit` columns first, down to their least width; then the app takes columns away. */
function template(
  columns: readonly RecordColumn[],
  { ticks, actions }: RecordParts,
  widths: ReadonlyMap<string, number>,
): string {
  const own = columns.map((column) => {
    const letters = widths.get(column.id);
    // Alone it takes whatever there is.
    const least = columns.length === 1 ? "0" : `${column.least}rem`;
    if (letters !== undefined) return `minmax(${least}, calc(${letters}ch + var(--fd-space) * 3))`;
    return `minmax(${least}, ${column.width === "wide" ? 3 : 1}fr)`;
  });
  // One that takes what is left, or a table of short columns would leave the end empty.
  const [first] = columns;
  const all =
    widths.size === columns.length
      ? [`minmax(${columns.length === 1 ? 0 : (first?.least ?? 0)}rem, 1fr)`, ...own.slice(1)]
      : own;
  return [ticks ? "var(--fd-row-height)" : "", ...all, actions ? "var(--fd-row-icon-hit)" : ""]
    .join(" ")
    .trim();
}
