/** Tabs in windows of their own (ADR-0038). */
export {
  type DetachedNotice,
  DetachedTabWindow,
  type DetachedTabWindowDeps,
} from "./detached-tab-window.ts";
export {
  DETACH_LIMIT_MS,
  type DetachedTabsOwner,
  DetachedWindows,
  type DetachedWindowsDeps,
  type DetachFailure,
} from "./detached-windows.ts";
export { NO_LUGGAGE, type TabCarrier } from "./tab-carrier.ts";
export { DETACHED_WINDOW_COMMANDS, type DetachedWindowContext } from "./window-commands.ts";
export { tabForWindow, tabFromWindow, workspaceTabsOwner } from "./workspace-tabs-owner.ts";
