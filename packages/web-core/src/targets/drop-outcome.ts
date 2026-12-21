/**
 * What a drop of items dragged inside the app does (owner decisions 2026-12-20 and 2026-12-21,
 * brief 11.5): the mouse copies or moves at once, Total Commander style; a finger has no Shift, so
 * a small menu at the drop point asks "Copy here" or "Move here", unless the device setting "Drop
 * on touch" says to always copy or always move. The drag layer only follows the outcome.
 */
import type { VfsPathDto } from "@fdash/contracts";
import type { DropTarget } from "./drag-drop.ts";
import type { DragPointer, DropVerdict } from "./drop-verdict.ts";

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
  /** Nothing happens. */
  | { readonly kind: "refused" };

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
 * What the drag image at the pointer shows for an outcome: copy, move or "not allowed". A drop
 * that asks shows its preferred choice.
 */
export function dragImageMode(outcome: DropOutcome): TransferMode | "refused" {
  switch (outcome.kind) {
    case "transfer":
      return outcome.mode;
    case "ask":
      return outcome.preferred;
    case "refused":
      return "refused";
  }
}

/** A choice of the drop menu. */
export interface DropChoice {
  readonly mode: TransferMode;
  readonly enabled: boolean;
  /** Highlighted as the default (focus starts on it). */
  readonly preferred: boolean;
}

/** The drop menu's choices for a drop that asks: "Copy here", then "Move here". */
export function dropChoices(ask: {
  readonly canMove: boolean;
  readonly preferred: TransferMode;
}): readonly DropChoice[] {
  return (["copy", "move"] as const).map((mode) => ({
    mode,
    enabled: mode === "copy" || ask.canMove,
    preferred: mode === ask.preferred,
  }));
}
