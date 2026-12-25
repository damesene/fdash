import { formatPathText, type VfsPathDto } from "@fdash-app/contracts";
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
  {
    // The open viewer's "Open with": another viewer that opens its file.
    id: "viewer.switch",
    titleKey: "commands.viewer.switch",
    icon: "openWith",
    isEnabled: (context) => (context.viewers?.shown()?.count ?? 0) > 1,
    run: (context) => {
      const shown = context.viewers?.shown();
      if (shown != null) context.viewers?.chooseViewer(shown);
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

/**
 * A viewer shows another file of its folder now (OQ-12, frame call `viewer.showing`, checked by
 * `FrameHost`): the active tab's cursor moves to it when the tab lists that file, so closing the
 * viewer leaves the cursor on the last file shown. A file the tab does not list (hidden, filtered
 * out, or the tab shows another folder) leaves the cursor where it is.
 */
export function followShownFile(
  context: Pick<BrowseContext, "workspace" | "dispatch" | "rowsOf">,
  path: VfsPathDto,
): void {
  const text = formatPathText(path);
  const row = (context.rowsOf(context.workspace.activePanel) ?? []).find(
    (candidate) => candidate.kind === "file" && formatPathText(candidate.path) === text,
  );
  if (row !== undefined) context.dispatch({ type: "setCursor", name: row.name });
}
