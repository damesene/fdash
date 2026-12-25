import type { BrowseContext } from "../commands/browse-context.ts";
import type { Command } from "../commands/command-registry.ts";
import { viewedFile } from "../commands/viewer-controls.ts";
import type { Row } from "../listing/listing-view.ts";
import { targetRows } from "../listing/target-rows.ts";
import { activeFolder } from "../workspace/workspace-state.ts";

/** View and "Open with…" run in the browse context, which carries the viewers (`ViewerControls`). */
export type ViewerCommandContext = BrowseContext;

/**
 * The one file the action is on (the marked row, else the cursor's; a context menu's scope) when
 * at least one viewer opens it; none for several marked rows.
 */
function viewable(context: ViewerCommandContext): Row | undefined {
  const rows = context.rowsOf(context.workspace.activePanel) ?? [];
  const folder = activeFolder(context.workspace);
  const targets = folder === undefined ? [] : targetRows(folder, rows, context.menuScope);
  const [row] = targets;
  if (targets.length !== 1 || row?.kind !== "file") return undefined;
  return (context.viewers?.count(viewedFile(row)) ?? 0) > 0 ? row : undefined;
}

/**
 * View (F3) and "Open with…" (owner decision 2026-12-21): the file in its default viewer, or the
 * choice of every viewer that opens it. Both apply only to one file some viewer opens.
 */
export const VIEWER_COMMANDS: readonly Command<ViewerCommandContext>[] = [
  {
    id: "entry.view",
    titleKey: "commands.entry.view",
    icon: "viewFile",
    isEnabled: (context) => viewable(context) !== undefined,
    run: (context) => {
      const row = viewable(context);
      if (row !== undefined) context.viewers?.view(viewedFile(row));
    },
  },
  {
    id: "entry.openWith",
    titleKey: "commands.entry.openWith",
    icon: "openWith",
    isEnabled: (context) => viewable(context) !== undefined,
    run: (context) => {
      const row = viewable(context);
      if (row !== undefined) context.viewers?.chooseViewer(viewedFile(row));
    },
  },
];
