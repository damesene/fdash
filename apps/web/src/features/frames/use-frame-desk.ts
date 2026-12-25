import { useCallback, useState } from "react";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import { isAttended } from "./attended.ts";
import { FrameDesk } from "./frame-desk.ts";

/** The desk of the main window, and whether the user is in the page of one of its tabs. */
export function useFrameDesk(store: WorkspaceStore) {
  const [desk] = useState(() => new FrameDesk());
  return {
    desk,
    isAttended: useCallback((tabId: string) => isAttended(store.getState(), desk, tabId), [store, desk]),
  };
}
