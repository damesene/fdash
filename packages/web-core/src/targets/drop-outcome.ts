/**
 * What a drop of items dragged inside the app does (owner decision 2026-12-20, brief 11.5): the
 * mouse copies or moves at once, Total Commander style; a finger has no Shift, so it is asked
 * "Copy here" or "Move here". The drag layer only follows the outcome.
 */
import type { VfsPathDto } from "@fdash/contracts";
import type { DropTarget } from "./drag-drop.ts";
import type { DragPointer, DropVerdict } from "./drop-verdict.ts";

export type DropOutcome =
  /** Copy or move now, without a dialog. */
  | {
      readonly kind: "transfer";
      readonly targetDir: VfsPathDto;
      readonly mode: "copy" | "move";
      readonly highlight: DropTarget;
    }
  /** Ask whether to copy or move; moving is offered only when `canMove`. */
  | {
      readonly kind: "ask";
      readonly targetDir: VfsPathDto;
      readonly canMove: boolean;
      readonly highlight: DropTarget;
    }
  /** Nothing happens. */
  | { readonly kind: "refused" };

export function dropOutcome(verdict: DropVerdict, pointer: DragPointer): DropOutcome {
  if (!verdict.allowed) return { kind: "refused" };
  const { targetDir, highlight } = verdict;
  return pointer === "mouse"
    ? { kind: "transfer", targetDir, mode: verdict.mode, highlight }
    : { kind: "ask", targetDir, canMove: verdict.canMove, highlight };
}

/**
 * What the drag image at the pointer shows for an outcome: copy, move or "not allowed". A drop
 * that asks shows copy, the first choice of its question.
 */
export function dragImageMode(outcome: DropOutcome): "copy" | "move" | "refused" {
  switch (outcome.kind) {
    case "transfer":
      return outcome.mode;
    case "ask":
      return "copy";
    case "refused":
      return "refused";
  }
}
