import { formatPathText, ROOTS_TEXT, type RootDto, type UserSettingsDto } from "@fdash-app/contracts";
import {
  Button,
  FileList,
  type FileListColumn,
  type FileListRow,
  type FileListVariant,
  type ListPointerEvent,
  type MenuAnchor,
  PathBar,
  pointAnchor,
  type RowClick,
  StatusMessage,
} from "@fdash-app/ui-kit";
import {
  crumbsOf,
  cursorIndex as cursorIndexOf,
  type FolderData,
  isWithin,
  itemCount,
  nameKey,
  sameLocation,
  selectionSummary,
  type TabLocation,
} from "@fdash-app/web-core";
import { type ReactNode, type Ref, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../features/errors/error-text.ts";
import { useInlineEditor } from "../features/files/inline-editor-context.tsx";
import { createFormatters, type Formatters } from "../features/panel/format.ts";
import { useListPlaces } from "../features/panel/list-places-context.tsx";
import { useRowDecorations } from "../features/panel/row-decorations-context.tsx";
import type { PanelView } from "../features/panel/use-panel-view.ts";
import { useContentProbe } from "../features/plugins/use-content-probe.ts";
import { useFileTypes } from "../features/plugins/use-file-types.ts";
import { usePluginColumnCells } from "../features/plugins/use-plugin-column-cells.ts";
import { useVisibleBlocks } from "../features/plugins/use-visible-blocks.ts";
import { toFileListRow } from "./file-list-row.ts";

/** How a drop target looks while dragged items are over it. */
export const DROP_OVER = "outline-2 -outline-offset-2 outline-drop-outline outline-dashed";

export type Formats = Pick<UserSettingsDto, "dateFormat" | "sizeFormat">;

function useFormatters(formats: Formats): Formatters {
  const { dateFormat, sizeFormat } = formats;
  return useMemo(() => createFormatters({ dateFormat, sizeFormat }), [dateFormat, sizeFormat]);
}

/** Events of a tab's file list (the same in both layouts). */
export interface ListEvents {
  readonly onRowClick: (index: number, click: RowClick) => void;
  readonly onRowOpen: (index: number) => void;
  /** A pointer went down in the list: on a row, or on none (`null`). */
  readonly onRowPress?: (index: number | null) => void;
  /** Mouse and pen buttons in the list (the pointer policy). */
  readonly onListPointer?: (event: ListPointerEvent) => void;
  /** Receives the list's element (the listbox), to anchor menus at its cursor row. */
  readonly onListElement?: (element: HTMLElement | null) => void;
  readonly onSort: (column: FileListColumn) => void;
  readonly onFocus: () => void;
  readonly onPageSize: (rows: number) => void;
  readonly onDownloadCurrent: () => void;
}

export interface TabListProps extends ListEvents {
  readonly tabId: string;
  readonly folder: FolderData;
  readonly view: PanelView;
  readonly roots: readonly RootDto[];
  readonly formats: Formats;
  readonly active: boolean;
  readonly focusToken: number;
  readonly variant: FileListVariant;
  /** The row a drop would go into (framed); -1 or absent: none. */
  readonly dropIndex?: number;
  /** Receives the list's scrolling element. */
  readonly viewportRef?: Ref<HTMLDivElement>;
}

/** A tab's file list, or why its folder cannot be shown. */
export function TabList(props: TabListProps) {
  const { t } = useTranslation();
  const { folder, view } = props;
  const formats = useFormatters(props.formats);
  const fileTypes = useFileTypes();
  // Formatting every row is the costly part, done once per listing. What changes while it is shown
  // (selection, thumbnails, plugins' answers) is put on the drawn rows alone (`drawnRow`).
  const rowAt = useMemo(() => {
    const texts = {
      readOnly: t("panel.readOnly"),
      parent: t("panel.parentRow"),
      folder: (count: number | undefined, formatted: string) =>
        count === undefined ? t("panel.rowFolder") : t("panel.rowFolderItems", { count, formatted }),
    };
    return (index: number): FileListRow | undefined => {
      const row = view.rows[index];
      return row === undefined ? undefined : toFileListRow(row, formats, fileTypes, texts);
    };
  }, [view.rows, formats, fileTypes, t]);
  const { blocks, onVisibleRange } = useVisibleBlocks();
  const { withColumns, extraColumns } = usePluginColumnCells(view.rows, props.variant, formats, blocks);
  const withProbedIcon = useContentProbe(view.rows, blocks);
  const { decorators, leadingOf } = useRowDecorations(view.rows, blocks);
  const selected = useMemo(() => new Set(folder.selection.map(nameKey)), [folder.selection]);
  const drawnRow = (cell: FileListRow, index: number): FileListRow => {
    const shown = withProbedIcon(withColumns(cell, index), index);
    const leading = leadingOf(index);
    const decorated = leading === undefined ? shown : { ...shown, leading };
    return selected.has(cell.id) ? { ...decorated, selected: true } : decorated;
  };
  const cursorIndex = useMemo(() => cursorIndexOf(view.rows, folder.cursor), [view.rows, folder.cursor]);
  const editor = useInlineEditor()(props.tabId, view.rows);
  const places = useListPlaces();
  const { viewportRef, onListElement } = props;
  const listRef = useCallback(
    (element: HTMLDivElement | null) => {
      onListElement?.(element);
      if (typeof viewportRef === "function") viewportRef(element);
      else if (viewportRef !== undefined && viewportRef !== null) viewportRef.current = element;
    },
    [viewportRef, onListElement],
  );
  // Rows of a narrowed view are others, and so are rows in another order: a place among them is none here, and the
  // cursor comes into view.
  const { key, dir } = folder.sort;
  const listed = `${textOf(folder.location)} ${key} ${dir}${view.narrowed === null ? "" : " narrowed"}`;
  const folderName = crumbsOf(folder.location, props.roots, t("panel.roots")).at(-1)?.label ?? "";

  if (view.status === "error") {
    return (
      <div className="grid content-start justify-items-start gap-3 p-4">
        <StatusMessage
          tone="error"
          text={t("panel.cannotList")}
          detail={view.error === undefined ? "" : errorText(t, view.error.error)}
        />
        {view.error?.error.kind === "api" && view.error.error.code === "NOT_A_DIRECTORY" ? (
          <Button onClick={props.onDownloadCurrent}>{t("panel.download")}</Button>
        ) : null}
      </div>
    );
  }
  return (
    <>
      {/* The modules' row decorators draw nothing; they report what replaces rows' icons. */}
      {decorators}
      <FileList
        label={folder.location === null ? t("panel.roots") : t("panel.files", { folder: folderName })}
        count={view.rows.length}
        rowAt={rowAt}
        drawnRow={drawnRow}
        cursorIndex={cursorIndex}
        cursorAsked={folder.cursorAsked}
        active={props.active}
        columns={{
          name: t("columns.name"),
          ext: t("columns.ext"),
          size: t("columns.size"),
          mtime: t("columns.mtime"),
        }}
        sort={folder.sort}
        focusToken={props.focusToken}
        variant={props.variant}
        dropIndex={props.dropIndex ?? -1}
        onRowClick={props.onRowClick}
        onRowOpen={props.onRowOpen}
        onSortClick={props.onSort}
        onFocus={props.onFocus}
        onPageSize={props.onPageSize}
        {...(props.onRowPress === undefined ? {} : { onRowPress: props.onRowPress })}
        {...(props.onListPointer === undefined ? {} : { onListPointer: props.onListPointer })}
        viewportRef={listRef}
        extraColumns={extraColumns}
        onVisibleRange={onVisibleRange}
        editor={editor}
        {...(places === null ? {} : { place: { id: props.tabId, content: listed, places } })}
      />
    </>
  );
}

export interface TabPathBarProps {
  readonly tabId: string;
  readonly folder: FolderData;
  readonly roots: readonly RootDto[];
  readonly label: string;
  readonly editToken: number;
  readonly onNavigate: (location: TabLocation) => void;
  readonly onSubmitPath: (text: string) => void;
  readonly onPathDone: () => void;
  /** The phone's path bar: the path menu (⋮). */
  readonly onPathMenu?: (anchor: HTMLElement) => void;
  /** A right click on the bar: the path menu at the pointer. */
  readonly onPathContextMenu?: (anchor: MenuAnchor) => void;
  /** The bar of the active one of several panels side by side (drawn accent-tinted). */
  readonly active?: boolean;
  /** What feature modules show at the end of the row (`pathRowEnd`, e.g. the bookmark button). */
  readonly end?: ReactNode;
}

/** The path bar of a tab: breadcrumbs, the typed path and what modules add at its end. */
export function TabPathBar(props: TabPathBarProps) {
  const { t } = useTranslation();
  const { location } = props.folder;
  // The row shows the tab's trail: the folder shown and the deeper folders it came up from.
  const trail = isWithin(location, props.folder.trail) ? props.folder.trail : location;
  const crumbs = crumbsOf(trail, props.roots, t("panel.roots"));
  return (
    <PathBar
      key={props.tabId}
      label={props.label}
      crumbs={crumbs.map((crumb, index) => ({ id: String(index), label: crumb.label }))}
      current={Math.max(
        0,
        crumbs.findIndex((crumb) => sameLocation(crumb.location, location)),
      )}
      text={textOf(location)}
      copyText={textOf(trail)}
      editLabel={t("panel.editPath")}
      inputLabel={t("panel.pathInput")}
      onCrumb={(index) => {
        const crumb = crumbs[index];
        if (crumb !== undefined) props.onNavigate(crumb.location);
      }}
      onSubmit={props.onSubmitPath}
      editToken={props.editToken}
      onDone={props.onPathDone}
      end={props.end}
      {...(props.active === undefined ? {} : { active: props.active })}
      {...(props.onPathMenu === undefined
        ? {}
        : { menu: { label: t("pathBar.menu"), onOpen: props.onPathMenu } })}
      {...(props.onPathContextMenu === undefined
        ? {}
        : {
            onContextMenu: (point: { readonly x: number; readonly y: number }) =>
              props.onPathContextMenu?.(pointAnchor(point.x, point.y)),
          })}
    />
  );
}

export interface PanelCountProps {
  /** `undefined`: the tab lists nothing, so there is nothing to count. */
  readonly folder: FolderData | undefined;
  readonly view: PanelView;
  readonly formats: Formats;
  readonly label: string;
  readonly message: string | null;
}

/**
 * What a panel's status line counts: loading, the panel's message, the selection or the item count,
 * of a narrowed view "12 of 340 items" (a live region named after the panel; the line around it is
 * ui-kit `StatusLine`).
 */
export function PanelCount({ folder, view, label, message, ...props }: PanelCountProps) {
  const { t } = useTranslation();
  const formats = useFormatters(props.formats);
  const summary = selectionSummary(view.rows, folder?.selection ?? []);
  if (folder === undefined) {
    return <CountLine label={label}>{message}</CountLine>;
  }
  if (view.status === "loading") {
    const { total } = view;
    const counted = t("panel.loadingItems", { count: total, formatted: formats.count(total) });
    return (
      <CountLine label={label} seen={total > 0 ? counted : undefined}>
        {t("panel.loading")}
      </CountLine>
    );
  }
  // The parent row is not an item of the folder.
  const items = itemCount(view.rows);
  return (
    <CountLine label={label}>
      {message !== null
        ? message
        : summary.count > 0
          ? t("panel.selection", {
              count: summary.count,
              selected: formats.count(summary.count),
              total: formats.count(items),
              size: formats.size(summary.bytes),
            })
          : view.narrowed !== null
            ? view.narrowed.of === null
              ? t("panel.matching", { count: items, formatted: formats.count(items) })
              : t("panel.itemsOf", {
                  count: view.narrowed.of,
                  shown: formats.count(items),
                  formatted: formats.count(view.narrowed.of),
                })
            : items === 0 && view.status === "ready"
              ? folder.location === null
                ? t("panel.noRoots")
                : t("panel.empty")
              : t("panel.items", {
                  count: items,
                  formatted: formats.count(items),
                })}
    </CountLine>
  );
}

/**
 * The text of a {@link PanelCount} in its live region. `seen` takes its place on the screen only: a number that changes
 * with every part of a folder would be read out each time.
 */
function CountLine(props: {
  readonly label: string;
  readonly seen?: string | undefined;
  readonly children: ReactNode;
}) {
  const { label, seen, children } = props;
  return (
    <p className="m-0 truncate">
      <span role="status" aria-label={label} className={seen === undefined ? undefined : "sr-only"}>
        {children}
      </span>
      {seen === undefined ? null : <span aria-hidden="true">{seen}</span>}
    </p>
  );
}

function textOf(location: TabLocation): string {
  return location === null ? ROOTS_TEXT : formatPathText(location);
}
