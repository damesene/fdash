/**
 * Where a drop goes and whether it may (owner decision 2026-12-20, brief 11.5, Total Commander
 * style): items dragged inside the app, or files dragged in from the computer. The app's drag
 * layer reports what is under the pointer as a {@link DropTarget}; everything else is decided
 * here: the folder, copy or move (Shift held), the element to highlight, and refusals.
 */
import type { VfsPathDto } from "@fdash-app/contracts";
import { parentOf } from "../commands/navigation.ts";
import { indexOfName, isFolder, type Row } from "../listing/listing-view.ts";
import { isWithin } from "../workspace/trail.ts";
import {
  activeTab,
  findTab,
  listedFolder,
  type PanelIndex,
  sameLocation,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";
import type { DropTarget } from "./drag-drop.ts";

/** What the drop layer knows besides the workspace. */
export interface DropContext {
  readonly workspace: WorkspaceState;
  /** Rows of a panel's active tab in view order; `undefined` while loading. */
  readonly rowsOf: (panel: PanelIndex) => readonly Row[] | undefined;
  /** Whether files can be written into a folder (`isWritableLocation`). */
  readonly isWritable: (path: VfsPathDto) => boolean;
}

/** What a drag inside the app carries: the folder it comes from and the items' paths. */
export interface DraggedItems {
  readonly from: VfsPathDto;
  readonly paths: readonly VfsPathDto[];
}

type DropMode = "copy" | "move";

/** Why nothing happens on a drop there. */
type DropRefusal =
  /** No folder listed: the roots overview (its rows too), a tab that lists nothing, the parent row of a root, a tab closed meanwhile. */
  | "noFolder"
  /** The folder the items are in already. */
  | "sameFolder"
  /** A dragged folder itself or a folder inside it. */
  | "intoItself"
  /** A folder that cannot be written (a read-only root, a mounted archive). */
  | "readOnly"
  /** A move out of a folder that cannot be written. */
  | "cannotMove";

export type DropVerdict =
  | {
      readonly allowed: true;
      readonly targetDir: VfsPathDto;
      readonly mode: DropMode;
      /** Whether the items may be moved, not only copied: their folder can be written. */
      readonly canMove: boolean;
      /** What to highlight: the folder row, or the panel or tab when the drop is on its folder. */
      readonly highlight: DropTarget;
    }
  | { readonly allowed: false; readonly reason: DropRefusal };

/** What drags: the mouse (a pen counts as one) or a finger. */
export type DragPointer = "mouse" | "touch";

/** The pointer of a drag and whether Shift is held now. */
export interface DragGesture {
  readonly pointer: DragPointer;
  readonly shift: boolean;
}

/**
 * Shift held while dragging moves instead of copying (Total Commander). Only the mouse has it: a
 * finger's drop asks (`dropOutcome`), whatever key a keyboard attached to the phone holds.
 */
function dropMode(gesture: DragGesture): DropMode {
  return gesture.pointer === "mouse" && gesture.shift ? "move" : "copy";
}

/**
 * The folder a target stands for and what to highlight: a folder row or the parent row (that
 * folder), any other row or the list around the rows (the panel's folder), a tab (its folder).
 * A panel showing the roots overview stands for no folder, whatever is under the pointer.
 */
function resolve(
  context: DropContext,
  target: DropTarget,
): { readonly dir: VfsPathDto | null; readonly highlight: DropTarget } {
  switch (target.kind) {
    case "tab": {
      const tab = findTab(context.workspace, target.tabId);
      return { dir: tab === undefined ? null : listedFolder(tab), highlight: target };
    }
    case "page":
      // It takes the files themselves (`dropAt`), so it stands for no folder: nothing is uploaded there.
      return { dir: null, highlight: target };
    case "panel":
      return { dir: listedFolder(activeTab(context.workspace, target.panel)), highlight: target };
    case "row": {
      const location = listedFolder(activeTab(context.workspace, target.panel));
      // The roots overview takes no drop, on its root rows neither (brief 11.5).
      if (location === null) return { dir: null, highlight: target };
      // By name: rows may have moved since the pointer came (a refresh); the frame follows the row.
      const rows = context.rowsOf(target.panel) ?? [];
      const index = indexOfName(rows, target.name);
      const row = rows[index];
      const panel: DropTarget = { kind: "panel", panel: target.panel };
      if (row === undefined) return resolve(context, panel);
      const highlight: DropTarget = { ...target, index };
      if (row.kind === "parent") return { dir: parentOf(location)?.location ?? null, highlight };
      return isFolder(row) ? { dir: row.path, highlight } : resolve(context, panel);
    }
  }
}

/** Whether items dragged inside the app may be dropped on `target`, and where they go. */
export function dropVerdict(
  context: DropContext,
  target: DropTarget,
  dragged: DraggedItems,
  gesture: DragGesture,
): DropVerdict {
  const { dir, highlight } = resolve(context, target);
  if (dir === null) return { allowed: false, reason: "noFolder" };
  if (sameLocation(dir, dragged.from)) return { allowed: false, reason: "sameFolder" };
  if (dragged.paths.some((path) => isWithin(path, dir))) return { allowed: false, reason: "intoItself" };
  if (!context.isWritable(dir)) return { allowed: false, reason: "readOnly" };
  const mode = dropMode(gesture);
  const canMove = context.isWritable(dragged.from);
  if (mode === "move" && !canMove) return { allowed: false, reason: "cannotMove" };
  return { allowed: true, targetDir: dir, mode, canMove, highlight };
}

/** Whether files dragged in from the computer may be dropped on `target` (an upload), and where. */
export function uploadDropVerdict(context: DropContext, target: DropTarget): DropVerdict {
  const { dir, highlight } = resolve(context, target);
  if (dir === null) return { allowed: false, reason: "noFolder" };
  if (!context.isWritable(dir)) return { allowed: false, reason: "readOnly" };
  return { allowed: true, targetDir: dir, mode: "copy", canMove: false, highlight };
}
