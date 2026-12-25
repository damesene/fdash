/**
 * What a drop of items dragged inside the app does (owner decisions 2026-12-20 and 2026-12-21,
 * brief 11.5): the mouse copies or moves at once, Total Commander style; a finger has no Shift, so
 * a small menu at the drop point asks "Copy here" or "Move here", unless the device setting "Drop
 * on touch" says to always copy or always move. The drag layer only follows the outcome.
 */
import type { VfsPathDto } from "@fdash-app/contracts";
import type { DropTarget } from "./drag-drop.ts";
import {
  type DragGesture,
  type DraggedItems,
  type DragPointer,
  type DropContext,
  type DropVerdict,
  dropVerdict,
} from "./drop-verdict.ts";

type TransferMode = "copy" | "move";

/** The device setting "Drop on touch": ask after the drop (the default), always copy, always move. */
export type TouchDropSetting = "ask" | TransferMode;

/** What a finger's drop follows: the setting and the choice made in the last drop menu. */
export interface TouchDropPreference {
  readonly setting: TouchDropSetting;
  readonly last: TransferMode;
}

export const DEFAULT_TOUCH_DROP: TouchDropPreference = { setting: "ask", last: "copy" };

export type DropOutcome =
  /** Copy or move now, without a question. */
  | {
      readonly kind: "transfer";
      readonly targetDir: VfsPathDto;
      readonly mode: TransferMode;
      readonly highlight: DropTarget;
    }
  /**
   * Ask whether to copy or move; moving is offered only when `canMove`. `preferred` is the choice
   * highlighted as the default: the last one made, copy when moving is not offered.
   */
  | {
      readonly kind: "ask";
      readonly targetDir: VfsPathDto;
      readonly canMove: boolean;
      readonly preferred: TransferMode;
      readonly highlight: DropTarget;
    }
  /** The page of the tab is told which items were dropped on it; nothing is copied or moved. */
  | { readonly kind: "hand"; readonly tabId: string; readonly highlight: DropTarget }
  /** Nothing happens. */
  | { readonly kind: "refused" };

/** What dropping items of the app on `target` does. A plugin's page takes them as they are, by mouse or finger. */
export function dropAt(
  context: DropContext,
  target: DropTarget,
  dragged: DraggedItems,
  gesture: DragGesture,
  touch?: TouchDropPreference,
): DropOutcome {
  if (target.kind === "page") return { kind: "hand", tabId: target.tabId, highlight: target };
  return dropOutcome(dropVerdict(context, target, dragged, gesture), gesture.pointer, touch);
}

/**
 * The outcome of a drop the verdict allows or refuses. A finger's drop asks unless the setting
 * says always copy, or always move where the items may move; "Always move" out of a folder that
 * cannot be written asks instead of copying silently (the menu shows why: Move is disabled).
 */
export function dropOutcome(
  verdict: DropVerdict,
  pointer: DragPointer,
  touch: TouchDropPreference = DEFAULT_TOUCH_DROP,
): DropOutcome {
  if (!verdict.allowed) return { kind: "refused" };
  const { targetDir, highlight, canMove } = verdict;
  if (pointer === "mouse") return { kind: "transfer", targetDir, mode: verdict.mode, highlight };
  if (touch.setting === "copy" || (touch.setting === "move" && canMove))
    return { kind: "transfer", targetDir, mode: touch.setting, highlight };
  const preferred = touch.last === "move" && canMove ? "move" : "copy";
  return { kind: "ask", targetDir, canMove, preferred, highlight };
}

/**
 * What the drag image at the pointer shows for an outcome: copy, move, "not allowed", or a plain
 * document when the drop will ask (owner 2026-12-21: before the menu it is not known yet whether
 * the items are copied or moved, so the image must not claim either) or hands them to a page.
 */
export function dragImageMode(outcome: DropOutcome): TransferMode | "ask" | "hand" | "refused" {
  switch (outcome.kind) {
    case "transfer":
      return outcome.mode;
    case "ask":
      return "ask";
    case "hand":
      return "hand";
    case "refused":
      return "refused";
  }
}

/** A choice of the drop menu: copy, move, or cancel (nothing happens). */
export interface DropChoice {
  readonly mode: TransferMode | "cancel";
  readonly enabled: boolean;
  /** Highlighted as the default (focus starts on it). */
  readonly preferred: boolean;
}

/**
 * The drop menu's choices for a drop that asks: "Copy here", "Move here", then "Cancel" (owner
 * 2026-12-21: cancelling is an item too, not only a tap outside or Back).
 */
export function dropChoices(ask: {
  readonly canMove: boolean;
  readonly preferred: TransferMode;
}): readonly DropChoice[] {
  const transfers = (["copy", "move"] as const).map((mode) => ({
    mode,
    enabled: mode === "copy" || ask.canMove,
    preferred: mode === ask.preferred,
  }));
  return [...transfers, { mode: "cancel", enabled: true, preferred: false }];
}
