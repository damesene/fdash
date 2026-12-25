import { activeTab, type WorkspaceState } from "@fdash-app/web-core";
import type { FrameDesk } from "./frame-desk.ts";

/**
 * Whether the user is in the page of a tab now (ADR-0045): only then may it open dialogs. Of two pages side by side
 * it is the one in the active panel.
 */
export function isAttended(workspace: WorkspaceState, desk: FrameDesk, tabId: string): boolean {
  return activeTab(workspace).id === tabId && desk.hasUser(tabId);
}
