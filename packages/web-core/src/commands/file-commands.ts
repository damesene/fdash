/**
 * Commands that change files (M3): copy, move (F5 and F6), rename, new folder, delete and upload.
 * Copying or moving to a folder of the user's choice is the clipboard (Copy or Cut, then Paste
 * there; owner decision 2026-12-20). They decide what the action applies to (the selection, else the entry under
 * the cursor) and where it goes (`TargetResolver`: the other panel's folder in the dual layout, the
 * folder picker otherwise); the app then asks the user in a dialog and prepares and submits the
 * plan. Nothing here talks to the core.
 */

import type { EntryDto, VfsPathDto } from "@fdash-app/contracts";
import { isEntryRow } from "../listing/listing-view.ts";
import { targetRows } from "../listing/target-rows.ts";
import { resolveTransferTarget } from "../targets/target-resolver.ts";
import { writableActiveFolder } from "../targets/writable-location.ts";
import { activeFolder, activeTab, listedFolder, sameLocation } from "../workspace/workspace-state.ts";
import type { BrowseContext } from "./browse-context.ts";
import type { CommandIcon } from "./command-icons.ts";
import type { Command } from "./command-registry.ts";
import { cursorToEdited, type InlineRename, inlineRenameOf } from "./inline-rename.ts";

/** An item an action applies to, with the name shown in dialogs. */
export interface ActionItem {
  readonly path: VfsPathDto;
  readonly displayName: string;
  readonly kind: EntryDto["kind"];
}

export type FileAction =
  | {
      readonly kind: "transfer";
      readonly mode: "copy" | "move";
      readonly items: readonly ActionItem[];
      readonly targetDir: VfsPathDto;
    }
  | { readonly kind: "mkdir"; readonly parent: VfsPathDto }
  /** `inline`: edited in the row's name cell (fine input), else in the rename dialog. */
  | { readonly kind: "rename"; readonly item: ActionItem; readonly inline?: InlineRename }
  | { readonly kind: "delete"; readonly items: readonly ActionItem[] }
  | { readonly kind: "upload"; readonly dir: VfsPathDto };

/** A copy or move whose target folder the user picks (folder picker, brief 11.5). */
export interface TargetRequest {
  readonly mode: "copy" | "move";
  readonly items: readonly ActionItem[];
}

export interface FileContext extends BrowseContext {
  /**
   * Opens the folder picker (open tabs first, then roots and modules' groups) for a transfer whose
   * target must be chosen. Without it, such transfers are disabled.
   */
  readonly askTarget?: (request: TargetRequest) => void;
  /** Whether files can be written at `path` (a writable configured root, not inside a mount). */
  readonly isWritable: (path: VfsPathDto) => boolean;
  /** Asks the user to confirm or complete the action, then runs it. */
  readonly requestAction: (action: FileAction) => void;
  /**
   * Whether an upload is running or its question about existing names waits; another one waits
   * until it ends (no parallel uploads).
   */
  readonly uploading?: boolean;
}

type FileCommand = Command<FileContext>;

/** The folder the active tab lists; `null` in the roots overview and in a tab that lists nothing. */
function here(context: FileContext): VfsPathDto | null {
  return listedFolder(activeTab(context.workspace));
}

/**
 * The selected entries in view order, else the entry under the cursor (only that one with the menu
 * scope `cursor`); never roots or the parent row, so with the cursor on the parent row and nothing
 * marked, entry actions have no target and are disabled.
 */
export function actionItems(context: FileContext): readonly ActionItem[] {
  const folder = activeFolder(context.workspace);
  if (folder === undefined || folder.location === null) return [];
  const rows = context.rowsOf(context.workspace.activePanel) ?? [];
  return targetRows(folder, rows, context.menuScope)
    .filter(isEntryRow)
    .map((row) => ({ path: row.path, displayName: row.displayName, kind: row.kind }));
}

function writableHere(context: FileContext): boolean {
  return writableActiveFolder(context) !== null;
}

/** Whether the items may leave the folder they are in: copying always, moving where writable. */
function sourceAllows(mode: "copy" | "move", context: FileContext): boolean {
  return actionItems(context).length > 0 && (mode === "copy" || writableHere(context));
}

/** F5 and F6: to the resolved target, or through the folder picker when the target is "ask". */
function transfer(mode: "copy" | "move", id: string, titleKey: string): FileCommand {
  const icon: CommandIcon = mode === "copy" ? "copyTo" : "moveTo";
  const target = (context: FileContext) => resolveTransferTarget(context.workspace, context.layout ?? "dual");
  return {
    id,
    titleKey,
    icon,
    isEnabled: (context) => {
      if (!sourceAllows(mode, context)) return false;
      const resolved = target(context);
      if (resolved.kind === "ask") return context.askTarget !== undefined;
      // Into the folder the items are in is a cycle (the core refuses it): both panels show it.
      return !sameLocation(resolved.dir, here(context)) && context.isWritable(resolved.dir);
    },
    run: (context) => {
      const resolved = target(context);
      const items = actionItems(context);
      if (resolved.kind === "ask") context.askTarget?.({ mode, items });
      else context.requestAction({ kind: "transfer", mode, items, targetDir: resolved.dir });
    },
  };
}

export const FILE_COMMANDS: readonly FileCommand[] = [
  transfer("copy", "entry.copy", "commands.entry.copy"),
  transfer("move", "entry.move", "commands.entry.move"),
  {
    id: "entry.rename",
    titleKey: "commands.entry.rename",
    icon: "rename",
    isEnabled: (context) => writableHere(context) && actionItems(context).length === 1,
    run: (context) => {
      const [item] = actionItems(context);
      if (item === undefined) return;
      const inline = inlineRenameOf(context);
      if (inline === null) {
        context.requestAction({ kind: "rename", item });
        return;
      }
      cursorToEdited(context, inline);
      context.requestAction({ kind: "rename", item, inline });
    },
  },
  {
    id: "folder.create",
    titleKey: "commands.folder.create",
    icon: "newFolder",
    isEnabled: writableHere,
    run: (context) => {
      const parent = here(context);
      if (parent !== null) context.requestAction({ kind: "mkdir", parent });
    },
  },
  {
    id: "entry.delete",
    titleKey: "commands.entry.delete",
    icon: "delete",
    isEnabled: (context) => writableHere(context) && actionItems(context).length > 0,
    run: (context) => context.requestAction({ kind: "delete", items: actionItems(context) }),
  },
  {
    id: "file.upload",
    titleKey: "commands.file.upload",
    icon: "upload",
    isEnabled: (context) => writableHere(context) && context.uploading !== true,
    run: (context) => {
      const dir = here(context);
      if (dir !== null) context.requestAction({ kind: "upload", dir });
    },
  },
];
