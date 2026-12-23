/**
 * What Enter in the inline rename editor does with the text (owner decision 2026-12-22): an
 * unchanged name closes the editor, a name that cannot be a name or that another entry of the
 * folder shown has already keeps it open with the reason, any other name is renamed to (the core
 * validates the plan as for the dialog).
 */
import type { PathSegmentDto } from "@fdash-app/contracts";
import { parseEditedName, sameSegment } from "./edited-name.ts";

export type InlineRenameCheck =
  | { readonly kind: "unchanged" }
  | { readonly kind: "invalid" }
  | { readonly kind: "exists" }
  | { readonly kind: "rename"; readonly name: PathSegmentDto };

/**
 * Checks the edited `text` of an entry named `original` against the names of the other entries
 * shown (`siblings`; a narrowed view shows fewer, then the job's conflict question still asks).
 * The editor edits names that are valid UTF-8 only, so the text is never in the escaped form.
 */
export function checkInlineRename(
  text: string,
  original: PathSegmentDto,
  siblings: readonly PathSegmentDto[],
): InlineRenameCheck {
  const name = parseEditedName(text, false);
  if (name === null) return { kind: "invalid" };
  if (sameSegment(name, original)) return { kind: "unchanged" };
  if (siblings.some((sibling) => sameSegment(sibling, name))) return { kind: "exists" };
  return { kind: "rename", name };
}
