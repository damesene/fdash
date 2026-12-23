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
  extensionOf,
  type FileTypeTable,
  isWithin,
  itemCount,
  nameKey,
  type Row,
  rowIcon,
  sameLocation,
  selectionSummary,
  type TabLocation,
  type TabState,
} from "@fdash-app/web-core";
import { type ReactNode, type Ref, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../features/errors/error-text.ts";
import { useInlineEditor } from "../features/files/inline-editor-context.tsx";
import { createFormatters, type Formatters } from "../features/panel/format.ts";
import { useRowDecorations } from "../features/panel/row-decorations-context.tsx";
import type { PanelView } from "../features/panel/use-panel-view.ts";
import { useContentProbe } from "../features/plugins/use-content-probe.ts";
import { useFileTypes } from "../features/plugins/use-file-types.ts";
import { usePluginColumnCells } from "../features/plugins/use-plugin-column-cells.ts";
import { useVisibleBlocks } from "../features/plugins/use-visible-blocks.ts";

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
  readonly tab: TabState;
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
  const { tab, view } = props;
  const formats = useFormatters(props.formats);
  const fileTypes = useFileTypes();
  // Formatting every row is the costly part; it does not depend on the selection, which changes
  // with every Space or Insert. Marking selected rows afterwards is a cheap pass.
  const cells = useMemo(
    () =>
      view.rows.map(
        (row): FileListRow =>
          toFileListRow(row, formats, fileTypes, {
            readOnly: t("panel.readOnly"),
            parent: t("panel.parentRow"),
          }),
      ),
    [view.rows, formats, fileTypes, t],
  );
  const { blocks, onVisibleRange } = useVisibleBlocks();
  const { withColumns, extraColumns } = usePluginColumnCells(view.rows, props.variant, formats, blocks);
  const withProbedIcons = useContentProbe(view.rows, blocks);
  const { decorators, leadingOf } = useRowDecorations(view.rows, blocks);
  const rows = useMemo(() => {
    const shown = withProbedIcons(withColumns(cells)).map((cell, index) => {
      const leading = leadingOf(index);
      return leading === undefined ? cell : { ...cell, leading };
    });
    if (tab.selection.length === 0) return shown;
    const selected = new Set(tab.selection.map(nameKey));
    return shown.map((cell) => (selected.has(cell.id) ? { ...cell, selected: true } : cell));
  }, [cells, withColumns, withProbedIcons, leadingOf, tab.selection]);
  const cursorIndex = cursorIndexOf(view.rows, tab.cursor);
  const editor = useInlineEditor()(tab.id, view.rows);
  const { viewportRef, onListElement } = props;
  const listRef = useCallback(
    (element: HTMLDivElement | null) => {
      onListElement?.(element);
      if (typeof viewportRef === "function") viewportRef(element);
      else if (viewportRef !== undefined && viewportRef !== null) viewportRef.current = element;
    },
    [viewportRef, onListElement],
  );
  const folder = crumbsOf(tab.location, props.roots, t("panel.roots")).at(-1)?.label ?? "";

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
        label={tab.location === null ? t("panel.roots") : t("panel.files", { folder })}
        rows={rows}
        cursorIndex={cursorIndex}
        active={props.active}
        columns={{
          name: t("columns.name"),
          ext: t("columns.ext"),
          size: t("columns.size"),
          mtime: t("columns.mtime"),
        }}
        sort={tab.sort}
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
      />
    </>
  );
}

export interface TabPathBarProps {
  readonly tab: TabState;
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
  const { location } = props.tab;
  // The row shows the tab's trail: the folder shown and the deeper folders it came up from.
  const trail = isWithin(location, props.tab.trail) ? props.tab.trail : location;
  const crumbs = crumbsOf(trail, props.roots, t("panel.roots"));
  return (
    <PathBar
      key={props.tab.id}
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
  readonly tab: TabState;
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
export function PanelCount({ tab, view, label, message, ...props }: PanelCountProps) {
  const { t } = useTranslation();
  const formats = useFormatters(props.formats);
  const summary = selectionSummary(view.rows, tab.selection);
  // The parent row is not an item of the folder.
  const items = itemCount(view.rows);
  return (
    <p className="m-0 truncate" role="status" aria-label={label}>
      {view.status === "loading"
        ? t("panel.loading")
        : message !== null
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
                ? tab.location === null
                  ? t("panel.noRoots")
                  : t("panel.empty")
                : t("panel.items", {
                    count: items,
                    formatted: formats.count(items),
                  })}
    </p>
  );
}

/** A tab's title: the folder's name, or "Roots" for the roots overview (its name; it shows an icon). */
export function tabTitle(location: TabLocation, roots: readonly RootDto[], rootsLabel: string): string {
  return crumbsOf(location, roots, rootsLabel).at(-1)?.label ?? "";
}

/** The icon a tab shows instead of its title: the roots overview's drive, so its tab is no `/`. */
export function tabIcon(location: TabLocation): { readonly icon?: "root" } {
  return location === null ? { icon: "root" } : {};
}

/** A row's icon as the list draws it: the core's kind, and a file type's own icon (OQ-7). */
function iconOf(row: Row, fileTypes: FileTypeTable): Pick<FileListRow, "icon" | "iconSvg"> {
  const { icon, fileType } = rowIcon(row, fileTypes);
  return fileType === undefined ? { icon } : { icon, iconSvg: fileType.iconSvg };
}

function toFileListRow(
  row: Row,
  formats: Formatters,
  fileTypes: FileTypeTable,
  texts: { readonly readOnly: string; readonly parent: string },
): FileListRow {
  const { readOnly } = texts;
  if (row.kind === "parent") {
    // `..` with empty columns; read out and shown below the name on a phone as "Parent folder".
    const parent = { name: row.displayName, ext: "", size: "", modified: "", kind: row.kind };
    return {
      ...parent,
      id: nameKey(row.name),
      ...iconOf(row, fileTypes),
      selected: false,
      hidden: false,
      label: texts.parent,
      note: texts.parent,
    };
  }
  return {
    id: nameKey(row.name),
    name: row.displayName,
    ext: extensionOf(row),
    size: row.kind === "file" && row.size !== undefined ? formats.size(row.size) : "",
    modified: row.kind === "root" ? "" : formats.date(row.mtimeMs),
    kind: row.kind,
    ...iconOf(row, fileTypes),
    ...(row.childCount === undefined ? {} : { count: formats.count(row.childCount) }),
    selected: false,
    hidden: row.isHidden,
    ...(row.readOnly ? { description: readOnly } : {}),
  };
}

function textOf(location: TabLocation): string {
  return location === null ? ROOTS_TEXT : formatPathText(location);
}
