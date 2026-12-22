import type { VfsPathDto } from "@fdash/contracts";
import type { BrowseContext } from "../commands/browse-context.ts";
import type { Command } from "../commands/command-registry.ts";
import type { Row } from "../listing/listing-view.ts";
import { targetRows } from "../listing/target-rows.ts";
import { activeTab } from "../workspace/workspace-state.ts";

/** The app's viewer host as commands reach it (brief 8.7). */
export interface ViewerControls {
  /** How many viewers open the file (`viewersFor`); 0 hides View and Open with. */
  count(row: Row): number;
  /** Opens the file in its default viewer (F3). */
  view(path: VfsPathDto, name: string): void;
  /** Asks which viewer opens the file ("Open with…"). */
  chooseViewer(path: VfsPathDto, name: string): void;
  /** The file an open viewer shows and how many viewers open it; `null` while none is open. */
  shown(): { readonly path: VfsPathDto; readonly name: string; readonly count: number } | null;
  /** Closes the open viewer. */
  close(): void;
}

export interface ViewerCommandContext extends BrowseContext {
  /** Absent before plugins are known: View and Open with are disabled. */
  readonly viewers?: ViewerControls;
}

/**
 * The one file the action is on (the marked row, else the cursor's; a context menu's scope) when
 * at least one viewer opens it; none for several marked rows.
 */
function viewable(context: ViewerCommandContext): Row | undefined {
  const rows = context.rowsOf(context.workspace.activePanel) ?? [];
  const targets = targetRows(activeTab(context.workspace), rows, context.menuScope);
  const [row] = targets;
  if (targets.length !== 1 || row?.kind !== "file") return undefined;
  return (context.viewers?.count(row) ?? 0) > 0 ? row : undefined;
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
      if (row !== undefined) context.viewers?.view(row.path, row.displayName);
    },
  },
  {
    id: "entry.openWith",
    titleKey: "commands.entry.openWith",
    icon: "openWith",
    isEnabled: (context) => viewable(context) !== undefined,
    run: (context) => {
      const row = viewable(context);
      if (row !== undefined) context.viewers?.chooseViewer(row.path, row.displayName);
    },
  },
  {
    // The open viewer's "Open with": another viewer that opens its file.
    id: "viewer.switch",
    titleKey: "commands.viewer.switch",
    icon: "openWith",
    isEnabled: (context) => (context.viewers?.shown()?.count ?? 0) > 1,
    run: (context) => {
      const shown = context.viewers?.shown();
      if (shown != null) context.viewers?.chooseViewer(shown.path, shown.name);
    },
  },
  {
    // Escape or F3 in the viewer page (forwarded by the SDK), its Close button, Back.
    id: "viewer.close",
    titleKey: "commands.viewer.close",
    icon: "dismiss",
    isEnabled: (context) => context.viewers?.shown() != null,
    run: (context) => context.viewers?.close(),
  },
];
