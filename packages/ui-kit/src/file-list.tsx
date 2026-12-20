import { type Ref, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { listMetrics } from "./density.ts";
import { DETAILS_COLUMNS, type FileListRow, FileRow, type RowClick } from "./file-row.tsx";
import { useDensity, useInputDensity } from "./ui-root.tsx";

export type { FileListRow } from "./file-row.tsx";

/** One row as the list shows it; texts are already formatted and translated. */
export type FileListColumn = "name" | "ext" | "size" | "mtime";

/**
 * `details`: one row per entry with columns and a sortable header (desktop); `compact`: type icon and
 * name, date and size on a smaller second line, no header (brief 11.7 item 11). Row heights come
 * from the input and density of the `UiRoot` (`density.ts`).
 */
export type FileListVariant = "details" | "compact";

export interface FileListProps {
  /** Accessible name of the list, e.g. "Files in Movies". */
  readonly label: string;
  readonly rows: readonly FileListRow[];
  /** Index of the row under the cursor; -1 when there is none. */
  readonly cursorIndex: number;
  /** Whether the list belongs to the active panel (the cursor is drawn strongly). */
  readonly active: boolean;
  /**
   * Frame the list while it is the active one and has keyboard focus: set by layouts that show
   * several lists side by side, where the frame tells which one the keyboard steers.
   */
  readonly markActive?: boolean;
  readonly columns: Readonly<Record<FileListColumn, string>>;
  readonly sort: { readonly key: FileListColumn; readonly dir: "asc" | "desc" };
  /** Changes whenever the list should take keyboard focus. */
  readonly focusToken: number;
  readonly onRowClick: (index: number, click: RowClick) => void;
  readonly onRowOpen: (index: number) => void;
  readonly onSortClick: (column: FileListColumn) => void;
  readonly onFocus: () => void;
  /** Rows visible at once, for PageUp and PageDown. */
  readonly onPageSize: (rows: number) => void;
  readonly variant?: FileListVariant;
  /**
   * A pointer went down in the list: on row `index`, or on no row (`null`: blank space, the
   * header). The row a long-press or a drag starts from; `null` means none.
   */
  readonly onRowPress?: (index: number | null) => void;
  /** Receives the scrolling element (the app reads whether it is at its top, for pull to refresh). */
  readonly viewportRef?: Ref<HTMLDivElement>;
}

/** Rows rendered above and below the visible part. */
const OVERSCAN = 10;
/** Rows rendered when the viewport has no measured height yet (tests, first paint). */
const FALLBACK_VISIBLE = 40;

/**
 * The file list of a tab (brief 11.6, 11.7, 11.8, 11.10): a listbox whose options are the entries.
 * Focus stays on the listbox and `aria-activedescendant` names the cursor row, so the cursor works
 * with virtualised rows that come and go. Selection is `aria-selected`. Only visible rows are in
 * the DOM, so 10,000 entries scroll smoothly. Keys are handled by the app's keymap, not here.
 */
export function FileList(props: FileListProps) {
  const { rows, cursorIndex } = props;
  const twoLine = props.variant === "compact";
  const metrics = listMetrics(useInputDensity(), useDensity());
  const rowHeight = twoLine ? metrics.twoLineRowHeight : metrics.rowHeight;
  const id = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const { viewportRef } = props;
  const setViewport = useCallback(
    (element: HTMLDivElement | null) => {
      viewport.current = element;
      if (typeof viewportRef === "function") viewportRef(element);
      else if (viewportRef !== undefined && viewportRef !== null) viewportRef.current = element;
    },
    [viewportRef],
  );
  // The row a pointer went down on, until the press reaches the list itself (it bubbles there).
  const pressedRow = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(0);
  const [focused, setFocused] = useState(false);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (element === null) return undefined;
    const measure = () => setHeight(element.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const pageRows = height > 0 ? Math.max(1, Math.floor(height / rowHeight)) : FALLBACK_VISIBLE;
  const { onPageSize } = props;
  useEffect(() => onPageSize(pageRows), [pageRows, onPageSize]);

  // Keep the cursor row in view.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (element === null || cursorIndex < 0 || height === 0) return;
    const top = cursorIndex * rowHeight;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + rowHeight > element.scrollTop + height) element.scrollTop = top + rowHeight - height;
  }, [cursorIndex, height, rowHeight]);

  useEffect(() => {
    if (props.focusToken > 0) viewport.current?.focus({ preventScroll: true });
  }, [props.focusToken]);

  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
  const last = Math.min(rows.length, first + pageRows + 2 * OVERSCAN);
  const rowId = (index: number) => `${id}-row-${index}`;
  const cursorRow = rows[cursorIndex];
  // The cursor row is always rendered, so `aria-activedescendant` never names a missing element
  // (the viewport may not have scrolled to it yet).
  const rendered: number[] = [];
  if (cursorRow !== undefined && cursorIndex < first) rendered.push(cursorIndex);
  for (let index = first; index < last; index += 1) rendered.push(index);
  if (cursorRow !== undefined && cursorIndex >= last) rendered.push(cursorIndex);
  const strongCursor = props.active && focused;

  return (
    <div
      className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]"
      onPointerDown={() => {
        props.onRowPress?.(pressedRow.current);
        pressedRow.current = null;
      }}
    >
      {twoLine ? <div /> : <ListHeader {...props} />}
      <div
        ref={setViewport}
        role="listbox"
        aria-label={props.label}
        aria-multiselectable="true"
        aria-activedescendant={cursorRow === undefined ? undefined : rowId(cursorIndex)}
        tabIndex={0}
        className={cn(
          "min-h-0 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-y-contain bg-list-bg outline-none",
          props.active &&
            props.markActive === true &&
            "focus-visible:ring-2 focus-visible:ring-cursor-outline focus-visible:ring-inset",
        )}
        style={{ "--row-height": `${rowHeight}px`, "--list-height": `${rows.length * rowHeight}px` }}
        onFocus={() => {
          setFocused(true);
          props.onFocus();
        }}
        onBlur={() => setFocused(false)}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        <div className="relative h-(--list-height)">
          {rendered.map((index) => {
            const row = rows[index];
            if (row === undefined) return null;
            return (
              <FileRow
                key={row.key}
                id={rowId(index)}
                row={row}
                index={index}
                top={index * rowHeight}
                count={rows.length}
                twoLine={twoLine}
                cursor={index !== cursorIndex ? "none" : strongCursor ? "strong" : "subtle"}
                onClick={props.onRowClick}
                onOpen={props.onRowOpen}
                onPress={(pressed) => {
                  pressedRow.current = pressed;
                }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** The sortable column header of the details list. */
function ListHeader(props: FileListProps) {
  return (
    <div className={cn(DETAILS_COLUMNS, "border-b border-border bg-columns-bg")}>
      {(Object.keys(props.columns) as FileListColumn[]).map((column) => (
        <Button
          key={column}
          variant="ghost"
          tabIndex={-1}
          aria-pressed={props.sort.key === column}
          onClick={() => props.onSortClick(column)}
          className={cn(
            "h-auto min-h-0 min-w-0 justify-start rounded-none border-0 px-2 py-[0.2rem] text-muted-fg hover:bg-columns-hover-bg",
            props.sort.key === column && "text-columns-sort-fg",
          )}
        >
          <span className="truncate">
            {props.columns[column]}
            {props.sort.key === column ? (props.sort.dir === "asc" ? " ▲" : " ▼") : ""}
          </span>
        </Button>
      ))}
    </div>
  );
}
