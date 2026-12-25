/**
 * Where a rename is edited (owner decision 2026-12-22): on fine input inline in the row's name cell
 * (Total Commander style), on coarse input in the rename dialog. A name that is not valid UTF-8 is
 * edited in the dialog on every input: only it explains the `%XX` form such a name is edited in
 * (ADR-0004, decisions-log 2026-12-22).
 */
import type { InputMode } from "../layout/layout-policy.ts";
import { isEntryRow, isFolder } from "../listing/listing-view.ts";
import { targetRows } from "../listing/target-rows.ts";
import { activeFolder, activeTab, type EntryNameDto, type PanelIndex } from "../workspace/workspace-state.ts";
import type { BrowseContext } from "./browse-context.ts";

/** The entry an inline rename edits: the row of the active panel's tab, which gets the cursor. */
export interface InlineRename {
  readonly panel: PanelIndex;
  readonly tabId: string;
  /** The entry's name, valid UTF-8 (a string segment). */
  readonly name: string;
  /** A folder has no extension: its whole name is selected first. */
  readonly folder: boolean;
}

/** How the rename command lets the user edit a name on this input; the dialog when unknown. */
export function renameUi(input: InputMode | undefined): "inline" | "dialog" {
  return input === "fine" ? "inline" : "dialog";
}

/** The inline rename of the one target of the context, or `null` when the dialog edits it. */
export function inlineRenameOf(context: BrowseContext): InlineRename | null {
  if (renameUi(context.input) === "dialog") return null;
  const panel = context.workspace.activePanel;
  const tab = activeTab(context.workspace);
  const folder = activeFolder(context.workspace);
  if (folder === undefined) return null;
  const targets = targetRows(folder, context.rowsOf(panel) ?? [], context.menuScope).filter(isEntryRow);
  const [row] = targets;
  if (row === undefined || targets.length !== 1 || typeof row.name !== "string") return null;
  return { panel, tabId: tab.id, name: row.name, folder: isFolder(row) };
}

/** The cursor goes to the edited row, so the row is in view and stays where the editor is. */
export function cursorToEdited(context: BrowseContext, inline: InlineRename): void {
  const name: EntryNameDto = inline.name;
  context.dispatch({ type: "setCursor", name });
}
