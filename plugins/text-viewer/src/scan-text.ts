/** What the page says about a scan of fdash. */

import type { TextScanProgress } from "@fdash-app/plugin-sdk/web";

/** How far a scan is, after the name of what it does: `Searching, 34 %`. */
export function progressText(doing: string, progress: TextScanProgress): string {
  if (progress === "waiting" || progress.of === 0) return `${doing}…`;
  return `${doing}, ${String(Math.floor((progress.read / progress.of) * 100))} %`;
}
