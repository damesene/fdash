import { formatPathText, type RootDto, type UserSettingsDto } from "@fdash/contracts";
import {
  FileList,
  type FileListColumn,
  type FileListRow,
  PathBar,
  StatusMessage,
  TabStrip,
} from "@fdash/ui-kit";
import {
  extensionOf,
  indexOfName,
  nameKey,
  type PanelIndex,
  type PanelState,
  type Row,
  selectionSummary,
  type TabLocation,
} from "@fdash/web-core";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../features/errors/error-text.ts";
import { crumbsOf } from "../features/panel/crumbs.ts";
import { createFormatters, type Formatters } from "../features/panel/format.ts";
import type { PanelView } from "../features/panel/use-panel-view.ts";

export interface PanelProps {
  readonly index: PanelIndex;
  readonly panel: PanelState;
  readonly active: boolean;
  readonly view: PanelView;
  readonly roots: readonly RootDto[];
  readonly formats: Pick<UserSettingsDto, "dateFormat" | "sizeFormat">;
  readonly quickSearch: string | null;
  readonly focusToken: number;
  readonly message: string | null;
  readonly onRowClick: (
    index: number,
    modifiers: { readonly toggle: boolean; readonly range: boolean },
  ) => void;
  readonly onRowOpen: (index: number) => void;
  readonly onSort: (column: FileListColumn) => void;
  readonly onFocus: () => void;
  readonly onPageSize: (rows: number) => void;
  readonly onActivateTab: (tabId: string) => void;
  readonly onNewTab: () => void;
  readonly onNavigate: (location: TabLocation) => void;
  readonly onSubmitPath: (text: string) => void;
  readonly onDownloadCurrent: () => void;
  /** Changes whenever the path bar should open its text field. */
  readonly editToken: number;
  /** Editing the path ended (Enter or Escape). */
  readonly onPathDone: () => void;
}

/** One file panel: tab strip, path bar, file list and status line (brief 11.6). */
export function Panel(props: PanelProps) {
  const { t } = useTranslation();
  const tab = props.panel.tabs.find((candidate) => candidate.id === props.panel.activeTabId);
  if (tab === undefined) throw new Error("Workspace invariant broken: the active tab is not in its panel");
  const panelName = props.index === 0 ? t("panel.left") : t("panel.right");
  const { dateFormat, sizeFormat } = props.formats;
  const formats = useMemo(() => createFormatters({ dateFormat, sizeFormat }), [dateFormat, sizeFormat]);

  // Formatting every row is the costly part; it does not depend on the selection, which changes
  // with every Space or Insert. Marking selected rows afterwards is a cheap pass.
  const cells = useMemo(
    () => props.view.rows.map((row): FileListRow => toFileListRow(row, formats, t("panel.readOnly"))),
    [props.view.rows, formats, t],
  );
  const rows = useMemo(() => {
    if (tab.selection.length === 0) return cells;
    const selected = new Set(tab.selection.map(nameKey));
    return cells.map((cell) => (selected.has(cell.key) ? { ...cell, selected: true } : cell));
  }, [cells, tab.selection]);
  const cursorIndex = Math.max(0, indexOfName(props.view.rows, tab.cursor));
  const crumbs = crumbsOf(tab.location, props.roots, t("panel.roots"));
  const folder = crumbs.at(-1)?.label ?? "";
  const summary = selectionSummary(props.view.rows, tab.selection);

  return (
    <section className={`fd-panel${props.active ? " fd-panel-active" : ""}`} aria-label={panelName}>
      <TabStrip
        label={t("panel.tabs", { panel: panelName })}
        tabs={props.panel.tabs.map((candidate) => ({
          id: candidate.id,
          title: crumbsOf(candidate.location, props.roots, t("panel.roots")).at(-1)?.label ?? "",
          locked: candidate.locked,
        }))}
        activeTabId={props.panel.activeTabId}
        lockedLabel={t("panel.locked")}
        newTabLabel={t("panel.newTab")}
        onActivate={props.onActivateTab}
        onNewTab={props.onNewTab}
      />
      <PathBar
        key={tab.id}
        label={t("panel.path", { panel: panelName })}
        crumbs={crumbs.map((crumb, index) => ({ key: String(index), label: crumb.label }))}
        text={tab.location === null ? "" : formatPathText(tab.location)}
        editLabel={t("panel.editPath")}
        inputLabel={t("panel.pathInput")}
        onCrumb={(index) => {
          const crumb = crumbs[index];
          if (crumb !== undefined) props.onNavigate(crumb.location);
        }}
        onSubmit={props.onSubmitPath}
        editToken={props.editToken}
        onDone={props.onPathDone}
      />
      {props.view.status === "error" ? (
        <div className="fd-panel-error">
          <StatusMessage
            tone="error"
            title={t("panel.cannotList")}
            detail={props.view.error === undefined ? "" : errorText(t, props.view.error.error)}
          />
          {props.view.error?.error.kind === "api" && props.view.error.error.code === "NOT_A_DIRECTORY" ? (
            <button type="button" onClick={props.onDownloadCurrent}>
              {t("panel.download")}
            </button>
          ) : null}
        </div>
      ) : (
        <FileList
          label={tab.location === null ? t("panel.roots") : t("panel.files", { folder })}
          rows={rows}
          cursorIndex={props.view.rows.length === 0 ? -1 : cursorIndex}
          active={props.active}
          columns={{
            name: t("columns.name"),
            ext: t("columns.ext"),
            size: t("columns.size"),
            mtime: t("columns.mtime"),
          }}
          sort={tab.sort}
          focusToken={props.focusToken}
          onRowClick={props.onRowClick}
          onRowOpen={props.onRowOpen}
          onSortClick={props.onSort}
          onFocus={props.onFocus}
          onPageSize={props.onPageSize}
        />
      )}
      <p className="fd-status-line" role="status" aria-label={t("panel.status", { panel: panelName })}>
        {props.view.status === "loading"
          ? t("panel.loading")
          : props.quickSearch !== null
            ? t("panel.quickSearch", { query: props.quickSearch })
            : props.message !== null
              ? props.message
              : props.view.rows.length === 0 && props.view.status === "ready"
                ? tab.location === null
                  ? t("panel.noRoots")
                  : t("panel.empty")
                : summary.count > 0
                  ? t("panel.selection", {
                      count: summary.count,
                      selected: formats.count(summary.count),
                      total: formats.count(props.view.rows.length),
                      size: formats.size(summary.bytes),
                    })
                  : t("panel.items", {
                      count: props.view.rows.length,
                      formatted: formats.count(props.view.rows.length),
                    })}
      </p>
    </section>
  );
}

function toFileListRow(row: Row, formats: Formatters, readOnly: string): FileListRow {
  return {
    key: nameKey(row.name),
    name: row.displayName,
    ext: extensionOf(row),
    size: row.kind === "file" && row.size !== undefined ? formats.size(row.size) : "",
    modified: row.kind === "root" ? "" : formats.date(row.mtimeMs),
    kind: row.kind,
    selected: false,
    hidden: row.isHidden,
    ...(row.readOnly ? { description: readOnly } : {}),
  };
}
