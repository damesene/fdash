import { isRecord } from "../workspace/is-record.ts";
import type { TabPlace } from "./tab-kind.ts";

/** A stored place of a tab, as a kind stores the tab it was opened from; `undefined` when damaged. */
export function decodePlace(raw: unknown): TabPlace | undefined {
  return isRecord(raw) && typeof raw.panel === "number" && typeof raw.index === "number"
    ? { panel: raw.panel, index: raw.index }
    : undefined;
}
