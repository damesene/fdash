import type { FileListEditor, NameRange } from "@fdash-app/ui-kit";
import {
  activeTab,
  baseNameRange,
  checkInlineRename,
  folderData,
  type InlineRename,
  indexOfName,
  type PanelIndex,
  type Row,
  sameSegment,
  toggledNameRange,
} from "@fdash-app/web-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PanelView } from "../panel/use-panel-view.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import { actionErrorText } from "./action-error-text.ts";
import { isInlineRename, type useFileActions } from "./use-file-actions.ts";

/** Gives the editor of a tab's list: its rows in view order; `undefined` when none edits a name there. */
export type InlineEditorFor = (tabId: string, rows: readonly Row[]) => FileListEditor | undefined;

/** What the editor shows now, for one inline rename. */
interface Session {
  readonly inline: InlineRename;
  readonly text: string;
  readonly range: NameRange;
  /** Why Enter did not rename (checked here); a failure of the core comes with the dialog state. */
  readonly problem: "invalid" | "exists" | null;
  /** The core's answer to the last Enter is shown until the text changes. */
  readonly coreError: boolean;
}

/** The cursor follows a renamed entry once the listing shows it (`from` the old name, `to` the new). */
interface Follow {
  readonly panel: PanelIndex;
  readonly tabId: string;
  readonly from: string;
  readonly to: string;
  /** The cursor was on `from` when the rows were last seen. */
  cursorOnOld: boolean;
}

/**
 * The rename edited in its row on fine input (owner decision 2026-12-22, Total Commander style):
 * the web-core rename command decides it (`InlineRename`), `useFileActions` holds it like a
 * dialog and runs it exactly like the rename dialog (same plan, core validation and conflict
 * handling). This hook keeps the edited text and its selection (web-core `baseNameRange`,
 * `toggledNameRange`), checks Enter (`checkInlineRename`) and, once the renamed entry is listed,
 * puts the cursor on it if it is still on the old name.
 */
export function useInlineRename(options: {
  readonly store: WorkspaceStore;
  readonly files: ReturnType<typeof useFileActions>;
  readonly views: readonly [PanelView, PanelView];
}): InlineEditorFor {
  const { t } = useTranslation();
  const { store, files, views } = options;
  const open = isInlineRename(files.dialog) ? files.dialog : null;
  const inline = open?.action.inline;
  const [session, setSession] = useState<Session | null>(null);
  let shown = session;
  if (inline !== undefined && session?.inline !== inline) {
    shown = {
      inline,
      text: inline.name,
      range: baseNameRange(inline.name, inline.folder),
      problem: null,
      coreError: false,
    };
    setSession(shown);
  } else if (inline === undefined && session !== null) {
    shown = null;
    setSession(null);
  }
  const follow = useRef<Follow | null>(null);

  // The edited entry left the list (deleted elsewhere, another folder shown): the edit ends.
  const { cancelInline } = files;
  useEffect(() => {
    if (inline === undefined) return;
    const tab = activeTab(store.getState(), inline.panel);
    const view = views[inline.panel];
    if (tab.id !== inline.tabId || (view.status === "ready" && indexOfName(view.rows, inline.name) === -1))
      cancelInline();
  }, [inline, views, store, cancelInline]);

  useEffect(() => {
    const pending = follow.current;
    if (pending === null) return;
    const tab = activeTab(store.getState(), pending.panel);
    const view = views[pending.panel];
    if (tab.id !== pending.tabId || view.status !== "ready") return;
    if (indexOfName(view.rows, pending.to) !== -1) {
      if (pending.cursorOnOld) store.dispatch({ type: "setCursor", name: pending.to, tabId: tab.id });
      follow.current = null;
      return;
    }
    const cursor = folderData(tab)?.cursor ?? null;
    pending.cursorOnOld = cursor !== null && sameSegment(cursor, pending.from);
  }, [views, store]);

  const { confirm } = files;
  const submit = useCallback(
    async (current: Session, rows: readonly Row[]) => {
      const siblings = rows
        .filter((row) => row.kind !== "parent" && !sameSegment(row.name, current.inline.name))
        .map((row) => row.name);
      const check = checkInlineRename(current.text, current.inline.name, siblings);
      if (check.kind === "unchanged") return cancelInline();
      if (check.kind !== "rename") return setSession({ ...current, problem: check.kind });
      setSession({ ...current, coreError: true });
      const { panel, tabId, name } = current.inline;
      const submitted = await confirm({ name: check.name });
      if (submitted && typeof check.name === "string")
        follow.current = { panel, tabId, from: name, to: check.name, cursorOnOld: true };
    },
    [confirm, cancelInline],
  );

  return (tabId, rows) => {
    if (shown === null || open === null || shown.inline.tabId !== tabId) return undefined;
    const index = indexOfName(rows, shown.inline.name);
    if (index === -1) return undefined;
    const current = shown;
    const error =
      current.problem === "invalid"
        ? t("fileActions.rename.invalid")
        : current.problem === "exists"
          ? t("fileActions.rename.exists", { name: current.text })
          : open.error === null || !current.coreError
            ? undefined
            : actionErrorText(t, open.error);
    return {
      index,
      label: t("fileActions.rename.field", { name: current.inline.name }),
      value: current.text,
      range: current.range,
      ...(error === undefined ? {} : { error }),
      busy: open.busy,
      onChange: (text) =>
        setSession((last) => (last === null ? null : { ...last, text, problem: null, coreError: false })),
      onSubmit: () => void submit(current, rows),
      onCancel: cancelInline,
      onToggleRange: (range) =>
        setSession((last) =>
          last === null ? null : { ...last, range: toggledNameRange(last.text, last.inline.folder, range) },
        ),
    };
  };
}
