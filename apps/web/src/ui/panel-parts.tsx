import { formatPathText, ROOTS_TEXT, type RootDto, type UserSettingsDto } from "@fdash/contracts";
import {
  Button,
  FileList,
  type FileListColumn,
  type FileListRow,
  type FileListVariant,
  PathBar,
  type RowClick,
  StatusMessage,
} from "@fdash/ui-kit";
import {
  entryIcon,
  extensionOf,
  indexOfName,
  nameKey,
  type Row,
  selectionSummary,
  type TabLocation,
  type TabState,
} from "@fdash/web-core";
import { type Ref, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../features/errors/error-text.ts";
import { crumbsOf } from "../features/panel/crumbs.ts";
import { createFormatters, type Formatters } from "../features/panel/format.ts";
import type { PanelView } from "../features/panel/use-panel-view.ts";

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
  /** Frame the active list (layouts with lists side by side; see `FileList`). */
  readonly markActive?: boolean;
  readonly focusToken: number;
  readonly variant: FileListVariant;
  /** Receives the list's scrolling element. */
  readonly viewportRef?: Ref<HTMLDivElement>;
}

/** A tab's file list, or why its folder cannot be shown. */
export function TabList(props: TabListProps) {
  const { t } = useTranslation();
  const { tab, view } = props;
  const formats = useFormatters(props.formats);
  // Formatting every row is the costly part; it does not depend on the selection, which changes
  // with every Space or Insert. Marking selected rows afterwards is a cheap pass.
  const cells = useMemo(
    () => view.rows.map((row): FileListRow => toFileListRow(row, formats, t("panel.readOnly"))),
    [view.rows, formats, t],
  );
  const rows = useMemo(() => {
    if (tab.selection.length === 0) return cells;
    const selected = new Set(tab.selection.map(nameKey));
    return cells.map((cell) => (selected.has(cell.key) ? { ...cell, selected: true } : cell));
  }, [cells, tab.selection]);
  const cursorIndex = Math.max(0, indexOfName(view.rows, tab.cursor));
  const folder = crumbsOf(tab.location, props.roots, t("panel.roots")).at(-1)?.label ?? "";

  if (view.status === "error") {
    return (
      <div className="grid content-start justify-items-start gap-3 p-4">
        <StatusMessage
          tone="error"
          title={t("panel.cannotList")}
          detail={view.error === undefined ? "" : errorText(t, view.error.error)}
        />
        {view.error?.error.kind === "api" && view.error.error.code === "NOT_A_DIRECTORY" ? (
          <Button onClick={props.onDownloadCurrent}>{t("panel.download")}</Button>
        ) : null}
      </div>
    );
  }
  return (
    <FileList
      label={tab.location === null ? t("panel.roots") : t("panel.files", { folder })}
      rows={rows}
      cursorIndex={view.rows.length === 0 ? -1 : cursorIndex}
      active={props.active}
      markActive={props.markActive === true}
      columns={{
        name: t("columns.name"),
        ext: t("columns.ext"),
        size: t("columns.size"),
        mtime: t("columns.mtime"),
      }}
      sort={tab.sort}
      focusToken={props.focusToken}
      variant={props.variant}
      onRowClick={props.onRowClick}
      onRowOpen={props.onRowOpen}
      onSortClick={props.onSort}
      onFocus={props.onFocus}
      onPageSize={props.onPageSize}
      {...(props.onRowPress === undefined ? {} : { onRowPress: props.onRowPress })}
      {...(props.viewportRef === undefined ? {} : { viewportRef: props.viewportRef })}
    />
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
  /** The bar of the active one of several panels side by side (drawn accent-tinted). */
  readonly active?: boolean;
}

/** The path bar of a tab: breadcrumbs and the typed path. */
export function TabPathBar(props: TabPathBarProps) {
  const { t } = useTranslation();
  const crumbs = crumbsOf(props.tab.location, props.roots, t("panel.roots"));
  return (
    <PathBar
      key={props.tab.id}
      label={props.label}
      crumbs={crumbs.map((crumb, index) => ({ key: String(index), label: crumb.label }))}
      text={props.tab.location === null ? ROOTS_TEXT : formatPathText(props.tab.location)}
      editLabel={t("panel.editPath")}
      inputLabel={t("panel.pathInput")}
      onCrumb={(index) => {
        const crumb = crumbs[index];
        if (crumb !== undefined) props.onNavigate(crumb.location);
      }}
      onSubmit={props.onSubmitPath}
      editToken={props.editToken}
      onDone={props.onPathDone}
      {...(props.active === undefined ? {} : { active: props.active })}
      {...(props.onPathMenu === undefined
        ? {}
        : { menu: { label: t("pathBar.menu"), onOpen: props.onPathMenu } })}
    />
  );
}

export interface StatusLineProps {
  readonly tab: TabState;
  readonly view: PanelView;
  readonly formats: Formats;
  readonly label: string;
  readonly quickSearch: string | null;
  readonly message: string | null;
}

/** What the status line says: loading, quick search, a message, the selection or the item count. */
export function StatusLine({ tab, view, label, quickSearch, message, ...props }: StatusLineProps) {
  const { t } = useTranslation();
  const formats = useFormatters(props.formats);
  const summary = selectionSummary(view.rows, tab.selection);
  return (
    <p
      className="m-0 truncate border-t border-border bg-statusbar-bg px-2 py-[0.2rem] text-muted-fg coarse:py-0.5 coarse:text-meta"
      role="status"
      aria-label={label}
    >
      {view.status === "loading"
        ? t("panel.loading")
        : quickSearch !== null
          ? t("panel.quickSearch", { query: quickSearch })
          : message !== null
            ? message
            : view.rows.length === 0 && view.status === "ready"
              ? tab.location === null
                ? t("panel.noRoots")
                : t("panel.empty")
              : summary.count > 0
                ? t("panel.selection", {
                    count: summary.count,
                    selected: formats.count(summary.count),
                    total: formats.count(view.rows.length),
                    size: formats.size(summary.bytes),
                  })
                : t("panel.items", {
                    count: view.rows.length,
                    formatted: formats.count(view.rows.length),
                  })}
    </p>
  );
}

/** A tab's title in a tab strip: the folder's name, or "Roots". */
export function tabTitle(location: TabLocation, roots: readonly RootDto[], rootsLabel: string): string {
  return crumbsOf(location, roots, rootsLabel).at(-1)?.label ?? "";
}

function toFileListRow(row: Row, formats: Formatters, readOnly: string): FileListRow {
  return {
    key: nameKey(row.name),
    name: row.displayName,
    ext: extensionOf(row),
    size: row.kind === "file" && row.size !== undefined ? formats.size(row.size) : "",
    modified: row.kind === "root" ? "" : formats.date(row.mtimeMs),
    kind: row.kind,
    icon: entryIcon(row),
    ...(row.childCount === undefined ? {} : { count: formats.count(row.childCount) }),
    selected: false,
    hidden: row.isHidden,
    ...(row.readOnly ? { description: readOnly } : {}),
  };
}
