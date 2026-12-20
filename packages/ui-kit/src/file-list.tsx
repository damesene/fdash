import { type MouseEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

/** One row as the list shows it; texts are already formatted and translated. */
export interface FileListRow {
  /** Stable key of the entry (unique in the list). */
  readonly key: string;
  readonly name: string;
  readonly ext: string;
  readonly size: string;
  readonly modified: string;
  readonly kind: "root" | "directory" | "file" | "symlink" | "other";
  readonly selected: boolean;
  readonly hidden: boolean;
  /** Read out after the name, e.g. "read-only" for a root. */
  readonly description?: string;
}

export type FileListColumn = "name" | "ext" | "size" | "mtime";

export interface FileListProps {
  /** Accessible name of the list, e.g. "Files in Movies". */
  readonly label: string;
  readonly rows: readonly FileListRow[];
  /** Index of the row under the cursor; -1 when there is none. */
  readonly cursorIndex: number;
  /** Whether the list belongs to the active panel (the cursor is drawn strongly). */
  readonly active: boolean;
  readonly columns: Readonly<Record<FileListColumn, string>>;
  readonly sort: { readonly key: FileListColumn; readonly dir: "asc" | "desc" };
  /** Changes whenever the list should take keyboard focus. */
  readonly focusToken: number;
  readonly onRowClick: (
    index: number,
    modifiers: { readonly toggle: boolean; readonly range: boolean },
  ) => void;
  readonly onRowOpen: (index: number) => void;
  readonly onSortClick: (column: FileListColumn) => void;
  readonly onFocus: () => void;
  /** Rows visible at once, for PageUp and PageDown. */
  readonly onPageSize: (rows: number) => void;
}

/** Row height in pixels; fixed so the list can be virtualised without measuring rows. */
export const FILE_ROW_HEIGHT = 28;
/** Rows rendered above and below the visible part. */
const OVERSCAN = 10;
/** Rows rendered when the viewport has no measured height yet (tests, first paint). */
const FALLBACK_VISIBLE = 40;

const KIND_MARK: Readonly<Record<FileListRow["kind"], string>> = {
  root: "▣",
  directory: "▸",
  file: "",
  symlink: "↪",
  other: "·",
};

/**
 * The details list of a panel (brief 11.6, 11.8, 11.10): a listbox whose options are the entries.
 * Focus stays on the listbox and `aria-activedescendant` names the cursor row, so the cursor works
 * with virtualised rows that come and go. Selection is `aria-selected`. Only visible rows are in
 * the DOM, so 10,000 entries scroll smoothly. Keys are handled by the app's keymap, not here.
 */
export function FileList(props: FileListProps) {
  const { rows, cursorIndex } = props;
  const id = useId();
  const viewport = useRef<HTMLDivElement>(null);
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

  const pageRows = height > 0 ? Math.max(1, Math.floor(height / FILE_ROW_HEIGHT)) : FALLBACK_VISIBLE;
  const { onPageSize } = props;
  useEffect(() => onPageSize(pageRows), [pageRows, onPageSize]);

  // Keep the cursor row in view.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (element === null || cursorIndex < 0 || height === 0) return;
    const top = cursorIndex * FILE_ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + FILE_ROW_HEIGHT > element.scrollTop + height)
      element.scrollTop = top + FILE_ROW_HEIGHT - height;
  }, [cursorIndex, height]);

  useEffect(() => {
    if (props.focusToken > 0) viewport.current?.focus({ preventScroll: true });
  }, [props.focusToken]);

  const first = Math.max(0, Math.floor(scrollTop / FILE_ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(rows.length, first + pageRows + 2 * OVERSCAN);
  const rowId = (index: number) => `${id}-row-${index}`;
  const cursorRow = rows[cursorIndex];
  // The cursor row is always rendered, so `aria-activedescendant` never names a missing element
  // (the viewport may not have scrolled to it yet).
  const rendered: number[] = [];
  if (cursorRow !== undefined && cursorIndex < first) rendered.push(cursorIndex);
  for (let index = first; index < last; index += 1) rendered.push(index);
  if (cursorRow !== undefined && cursorIndex >= last) rendered.push(cursorIndex);

  const click = (index: number) => (event: MouseEvent) => {
    props.onRowClick(index, { toggle: event.ctrlKey || event.metaKey, range: event.shiftKey });
  };

  return (
    <div className={`fd-file-list${props.active ? " fd-file-list-active" : ""}`}>
      <div className="fd-file-list-header">
        {(Object.keys(props.columns) as FileListColumn[]).map((column) => (
          <button
            key={column}
            type="button"
            tabIndex={-1}
            className={`fd-col fd-col-${column}`}
            aria-pressed={props.sort.key === column}
            onClick={() => props.onSortClick(column)}
          >
            {props.columns[column]}
            {props.sort.key === column ? (props.sort.dir === "asc" ? " ▲" : " ▼") : ""}
          </button>
        ))}
      </div>
      <div
        ref={viewport}
        className="fd-file-list-viewport"
        role="listbox"
        aria-label={props.label}
        aria-multiselectable="true"
        aria-activedescendant={cursorRow === undefined ? undefined : rowId(cursorIndex)}
        tabIndex={0}
        onFocus={props.onFocus}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        <div style={{ height: rows.length * FILE_ROW_HEIGHT, position: "relative" }}>
          {rendered.map((index) => {
            const row = rows[index];
            if (row === undefined) return null;
            return (
              // biome-ignore lint/a11y/useFocusableInteractive: options of an aria-activedescendant listbox are not focusable themselves; the listbox holds focus.
              // biome-ignore lint/a11y/useKeyWithClickEvents: keys reach the list through the app keymap on the focused listbox.
              <div
                key={row.key}
                id={rowId(index)}
                role="option"
                aria-selected={row.selected}
                aria-setsize={rows.length}
                aria-posinset={index + 1}
                aria-label={row.name}
                aria-description={row.description}
                className={[
                  "fd-row",
                  index === cursorIndex ? "fd-row-cursor" : "",
                  row.selected ? "fd-row-selected" : "",
                  row.hidden ? "fd-row-hidden" : "",
                ].join(" ")}
                style={{
                  position: "absolute",
                  top: index * FILE_ROW_HEIGHT,
                  height: FILE_ROW_HEIGHT,
                  left: 0,
                  right: 0,
                }}
                onClick={click(index)}
                onDoubleClick={() => props.onRowOpen(index)}
              >
                <span className="fd-col fd-col-name">
                  <span className="fd-kind" aria-hidden="true">
                    {KIND_MARK[row.kind]}
                  </span>
                  {row.name}
                </span>
                <span className="fd-col fd-col-ext">{row.ext}</span>
                <span className="fd-col fd-col-size">{row.size}</span>
                <span className="fd-col fd-col-mtime">{row.modified}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
