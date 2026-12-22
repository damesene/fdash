/**
 * The cursor keeps its place when its row goes away (owner decision 2026-12-21): after a delete, a
 * move out of the folder or a change made elsewhere, the cursor goes to the row that took its
 * place, the nearest row below it that is still there, else the nearest above. A cursor whose row
 * is still there stays, so deleting only marked rows elsewhere leaves it where it was.
 */
import type { EntryNameDto } from "../workspace/workspace-state.ts";
import { indexOfName, nameKey, type Row } from "./listing-view.ts";

/**
 * Where the cursor goes when the rows of the same folder change from `before` to `after`;
 * `undefined` when it stays (its row is still there, it had none, or it was not in `before`).
 */
export function cursorAfterRowsChange(
  before: readonly Row[],
  after: readonly Row[],
  cursor: EntryNameDto | null,
): EntryNameDto | undefined {
  if (cursor === null || indexOfName(after, cursor) !== -1) return undefined;
  const from = indexOfName(before, cursor);
  if (from === -1) return undefined;
  const present = new Set(after.map((row) => nameKey(row.name)));
  const survives = (row: Row | undefined) => row !== undefined && present.has(nameKey(row.name));
  for (let index = from + 1; index < before.length; index += 1) {
    if (survives(before[index])) return before[index]?.name;
  }
  for (let index = from - 1; index >= 0; index -= 1) {
    if (survives(before[index])) return before[index]?.name;
  }
  return undefined;
}
