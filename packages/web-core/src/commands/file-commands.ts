/**
 * Commands that change files (M3): copy, move, rename, new folder, delete and upload. They decide
 * what the action applies to (the selection, else the entry under the cursor) and where it goes
 * (the other panel's folder); the app then asks the user in a dialog and prepares and submits the
 * plan. Nothing here talks to the core.
 */
import type { VfsPathDto } from "@fdash/contracts";
import { cursorRow, type Row } from "../listing/listing-view.ts";
import { activeTab, type PanelIndex, sameLocation, sameName } from "../workspace/workspace.ts";
import type { BrowseContext } from "./browse-commands.ts";
import type { Command } from "./command-registry.ts";

/** An item an action applies to, with the name shown in dialogs. */
export interface ActionItem {
  readonly path: VfsPathDto;
  readonly displayName: string;
}

export type FileAction =
  | {
      readonly kind: "transfer";
      readonly mode: "copy" | "move";
      readonly items: readonly ActionItem[];
      readonly targetDir: VfsPathDto;
    }
  | { readonly kind: "mkdir"; readonly parent: VfsPathDto }
  | { readonly kind: "rename"; readonly item: ActionItem }
  | { readonly kind: "delete"; readonly items: readonly ActionItem[] }
  | { readonly kind: "upload"; readonly dir: VfsPathDto };

export interface FileContext extends BrowseContext {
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

const other = (panel: PanelIndex): PanelIndex => (panel === 0 ? 1 : 0);

/** The folder shown in the active panel; `null` in the roots overview. */
function here(context: FileContext): VfsPathDto | null {
  return activeTab(context.workspace).location;
}

/** The selected entries in view order, else the entry under the cursor; never roots. */
export function actionItems(context: FileContext): readonly ActionItem[] {
  if (here(context) === null) return [];
  const tab = activeTab(context.workspace);
  const rows = context.rowsOf(context.workspace.activePanel) ?? [];
  const selected = rows.filter((row) => tab.selection.some((name) => sameName(name, row.name)));
  const chosen: readonly Row[] = selected.length > 0 ? selected : [cursorRow(rows, tab.cursor)].filter(isRow);
  return chosen
    .filter((row) => row.kind !== "root")
    .map((row) => ({ path: row.path, displayName: row.displayName }));
}

function isRow(row: Row | undefined): row is Row {
  return row !== undefined;
}

function writableHere(context: FileContext): boolean {
  const location = here(context);
  return location !== null && context.isWritable(location);
}

function transfer(mode: "copy" | "move", id: string, titleKey: string): FileCommand {
  const target = (context: FileContext) =>
    activeTab(context.workspace, other(context.workspace.activePanel)).location;
  return {
    id,
    titleKey,
    isEnabled: (context) => {
      const targetDir = target(context);
      return (
        actionItems(context).length > 0 &&
        targetDir !== null &&
        // Into the folder the items are in is a cycle (the core refuses it): both panels show it.
        !sameLocation(targetDir, here(context)) &&
        context.isWritable(targetDir) &&
        (mode === "copy" || writableHere(context))
      );
    },
    run: (context) => {
      const targetDir = target(context);
      if (targetDir === null) return;
      context.requestAction({ kind: "transfer", mode, items: actionItems(context), targetDir });
    },
  };
}

export const FILE_COMMANDS: readonly FileCommand[] = [
  transfer("copy", "entry.copy", "commands.entry.copy"),
  transfer("move", "entry.move", "commands.entry.move"),
  {
    id: "entry.rename",
    titleKey: "commands.entry.rename",
    isEnabled: (context) => writableHere(context) && actionItems(context).length === 1,
    run: (context) => {
      const [item] = actionItems(context);
      if (item !== undefined) context.requestAction({ kind: "rename", item });
    },
  },
  {
    id: "folder.create",
    titleKey: "commands.folder.create",
    isEnabled: writableHere,
    run: (context) => {
      const parent = here(context);
      if (parent !== null) context.requestAction({ kind: "mkdir", parent });
    },
  },
  {
    id: "entry.delete",
    titleKey: "commands.entry.delete",
    isEnabled: (context) => writableHere(context) && actionItems(context).length > 0,
    run: (context) => context.requestAction({ kind: "delete", items: actionItems(context) }),
  },
  {
    id: "file.upload",
    titleKey: "commands.file.upload",
    isEnabled: (context) => writableHere(context) && context.uploading !== true,
    run: (context) => {
      const dir = here(context);
      if (dir !== null) context.requestAction({ kind: "upload", dir });
    },
  },
];
