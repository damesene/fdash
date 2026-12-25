import {
  type PointerEvent,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { NO_BROWSER_MENU } from "./browser-menu-guard.ts";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { listMetrics } from "./density.ts";
import { DETAILS_COLUMNS, type FileListRow, FileRow, FileRowEditor, type RowClick } from "./file-row.tsx";
import { focusIsFree } from "./focus-return.ts";
import type { InlineNameEditorProps } from "./inline-name-editor.tsx";
import { useKeyedFocus } from "./keyed-focus.ts";
import { useDensity, useInputDensity } from "./ui-root.tsx";

export type { FileListRow } from "./file-row.tsx";

/**
 * A mouse or pen button in the list (fingers have their own gestures): pressed, moved while held,
 * released, or cancelled by the browser. `index` is the row under the pointer, `null` below the
 * rows or outside the list; positions are viewport pixels, `time` the event's time stamp.
 */
export interface ListPointerEvent {
  readonly phase: "down" | "move" | "up" | "cancel";
  readonly index: number | null;
  readonly button: number;
  /** Ctrl (or Command on macOS) was held. */
  readonly ctrl: boolean;
  readonly x: number;
  readonly y: number;
  readonly time: number;
}

/** One row as the list shows it; texts are already formatted and translated. */
export type FileListColumn = "name" | "ext" | "size" | "mtime";

/**
 * `details`: one row per entry with columns and a sortable header (desktop); `compact`: type icon and
 * name, date and size on a smaller second line, no header (brief 11.7 item 11). Row heights come
 * from the input and density of the `UiRoot` (`density.ts`).
 */
export type FileListVariant = "details" | "compact";

/** A name edited in its row (an inline rename): the row and the editor's props. */
export interface FileListEditor extends InlineNameEditorProps {
  readonly index: number;
}

export interface FileListProps {
  /** Accessible name of the list, e.g. "Files in Movies". */
  readonly label: string;
  readonly rows: readonly FileListRow[];
  /** Index of the row under the cursor; -1 when there is none. */
  readonly cursorIndex: number;
  /**
   * Whether the list belongs to the active panel: its cursor is drawn as the active one, whether
   * or not the list has keyboard focus at the moment (Total Commander style; no frame).
   */
  readonly active: boolean;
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
  /**
   * Mouse and pen buttons (owner decision 2026-12-20): what they do is the app's mouse policy.
   * Clicks and double clicks still arrive through `onRowClick` and `onRowOpen`.
   */
  readonly onListPointer?: (event: ListPointerEvent) => void;
  /** The row a drop would go into while something is dragged over it (framed and tinted); -1: none. */
  readonly dropIndex?: number;
  /** Receives the scrolling element (the app reads whether it is at its top, for pull to refresh). */
  readonly viewportRef?: Ref<HTMLDivElement>;
  /**
   * Columns after the fixed ones in the details variant (a plugin's), not sortable; each row's
   * `extra` holds their texts. The compact variant does not show them.
   */
  readonly extraColumns?: readonly { readonly id: string; readonly label: string }[];
  /** The rows rendered now (`first` to `last`, exclusive), as they change with scrolling. */
  readonly onVisibleRange?: (first: number, last: number) => void;
  /**
   * A row whose name is edited in place; the editor holds the focus. When it ends and the focus
   * went nowhere else, the list takes it back.
   */
  readonly editor?: FileListEditor | undefined;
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

  const { focusToken, active } = props;
  const requested = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new token asks for the focus; `active` only counts when the list appears.
  useEffect(() => {
    const element = viewport.current;
    if (element === null) return;
    // A list that appears (its tab replaced a tab of another kind) leaves the focus to who has it.
    const appears = !requested.current;
    requested.current = true;
    if (focusToken === 0) return;
    if (!appears || (active && focusIsFree(element))) element.focus({ preventScroll: true });
  }, [focusToken]);

  const editing = props.editor !== undefined;
  const wasEditing = useRef(false);
  useEffect(() => {
    const element = viewport.current;
    if (wasEditing.current && !editing && element !== null) {
      const focused = element.ownerDocument.activeElement;
      if (focused === null || focused === element.ownerDocument.body) element.focus({ preventScroll: true });
    }
    wasEditing.current = editing;
  }, [editing]);

  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
  const last = Math.min(rows.length, first + pageRows + 2 * OVERSCAN);
  const { onVisibleRange } = props;
  useEffect(() => {
    onVisibleRange?.(first, last);
  }, [first, last, onVisibleRange]);
  const extraCount = twoLine ? 0 : (props.extraColumns?.length ?? 0);
  const rowId = (index: number) => `${id}-row-${index}`;
  const cursorRow = rows[cursorIndex];
  // The cursor row is always rendered, so `aria-activedescendant` never names a missing element
  // (the viewport may not have scrolled to it yet).
  const rendered: number[] = [];
  if (cursorRow !== undefined && cursorIndex < first) rendered.push(cursorIndex);
  for (let index = first; index < last; index += 1) rendered.push(index);
  if (cursorRow !== undefined && cursorIndex >= last) rendered.push(cursorIndex);
  const { editor } = props;
  const editorRow = editor === undefined ? undefined : rows[editor.index];
  const cursor = props.active ? "active" : "inactive";
  const { onListPointer } = props;
  const keyed = useKeyedFocus();
  const pointer = (phase: ListPointerEvent["phase"]) => (event: PointerEvent<HTMLDivElement>) => {
    if (onListPointer === undefined || event.pointerType === "touch") return;
    if (phase === "move" && event.buttons === 0) return;
    const element = event.currentTarget;
    if (phase === "down") {
      // The middle button would start the browser's autoscroll; a held right button keeps
      // reporting moves and its release even outside the list.
      if (event.button === 1) event.preventDefault();
      if (event.button === 2) element.setPointerCapture?.(event.pointerId);
    }
    const box = element.getBoundingClientRect();
    const inside = event.clientY >= box.top && event.clientY < box.bottom;
    const at = Math.floor((event.clientY - box.top + element.scrollTop) / rowHeight);
    onListPointer({
      phase,
      index: inside && at >= 0 && at < rows.length ? at : null,
      button: event.button,
      ctrl: event.ctrlKey || event.metaKey,
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
    });
  };

  return (
    <div
      className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]"
      style={{
        "--list-columns":
          extraCount === 0
            ? "var(--fd-details-columns)"
            : `var(--fd-details-columns) repeat(${extraCount}, var(--fd-extra-column-width))`,
      }}
      onPointerDown={() => {
        props.onRowPress?.(pressedRow.current);
        pressedRow.current = null;
      }}
      // The browser's context menu never opens over a file list (owner decision 2026-12-20).
      {...NO_BROWSER_MENU}
    >
      {twoLine ? <div /> : <ListHeader {...props} />}
      {/* The listbox and, over it, an inline rename's field, which may not sit inside an option. */}
      <div
        className="relative grid min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]"
        style={{ "--row-height": `${rowHeight}px` }}
      >
        <div
          ref={setViewport}
          role="listbox"
          aria-label={props.label}
          aria-multiselectable="true"
          aria-activedescendant={cursorRow === undefined ? undefined : rowId(cursorIndex)}
          tabIndex={0}
          {...keyed.props}
          className="group/list min-h-0 touch-pan-y touch-pinch-zoom overflow-x-hidden overflow-y-auto overscroll-y-contain bg-list-bg outline-none"
          style={{ "--list-height": `${rows.length * rowHeight}px` }}
          onFocus={props.onFocus}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          onPointerDown={pointer("down")}
          onPointerMove={pointer("move")}
          onPointerUp={pointer("up")}
          onPointerCancel={pointer("cancel")}
        >
          <div className="relative h-(--list-height)">
            {rendered.map((index) => {
              const row = rows[index];
              if (row === undefined) return null;
              return (
                <FileRow
                  key={row.id}
                  id={rowId(index)}
                  row={row}
                  index={index}
                  top={index * rowHeight}
                  count={rows.length}
                  twoLine={twoLine}
                  cursor={index === cursorIndex ? cursor : "none"}
                  dropTarget={index === props.dropIndex}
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
        {editor === undefined || editorRow === undefined ? null : (
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <FileRowEditor
              row={editorRow}
              top={editor.index * rowHeight - scrollTop}
              twoLine={twoLine}
              editor={editor}
            />
          </div>
        )}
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
            "h-auto min-h-0 min-w-0 justify-start rounded-none border-0 px-2 py-line-pad text-muted-fg hover:bg-columns-hover-bg",
            props.sort.key === column && "text-columns-sort-fg",
          )}
        >
          <span className="truncate">
            {props.columns[column]}
            {props.sort.key === column ? (props.sort.dir === "asc" ? " ▲" : " ▼") : ""}
          </span>
        </Button>
      ))}
      {props.extraColumns?.map((column) => (
        <span key={column.id} className="min-w-0 truncate px-2 py-line-pad text-muted-fg">
          {column.label}
        </span>
      ))}
    </div>
  );
}
