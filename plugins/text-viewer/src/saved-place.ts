/** The place in the file a page keeps for its next start (`page.saveState`): a byte, which holds in a window of any width. */

import type { FramePage } from "@fdash-app/plugin-sdk/web";

/** What was saved, read back with care: an older version may have saved it. */
export function savedByte(state: FramePage["state"]): number {
  const byte = typeof state === "object" && state !== null && !Array.isArray(state) ? state.byte : undefined;
  return typeof byte === "number" && Number.isSafeInteger(byte) && byte > 0 ? byte : 0;
}
