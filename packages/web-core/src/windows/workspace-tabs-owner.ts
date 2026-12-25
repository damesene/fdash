import type { DetachedTab } from "@fdash-app/contracts";
import { lastTabReplacement, type TabPlaceContext } from "../commands/tab-place.ts";
import type { KindTab } from "../tab-kinds/tab-kind.ts";
import { decodeKind, encodeKind } from "../tab-kinds/tab-questions.ts";
import { findDetached } from "../workspace/tab-detach.ts";
import { DEFAULT_TAB_DEFAULTS, findTab, type WorkspaceState } from "../workspace/workspace-state.ts";
import type { DetachedTabsOwner, DetachFailure } from "./detached-windows.ts";

/** A tab for another window, which knows no other tabs: the opener stays behind. */
export function tabForWindow(tab: KindTab): DetachedTab {
  return encodeKind(tab, () => null);
}

/** What a window sent, read back; `undefined`: damaged, or of a kind this version does not have. */
export function tabFromWindow(tab: DetachedTab): KindTab | undefined {
  return decodeKind({ ...tab }, { defaults: DEFAULT_TAB_DEFAULTS, tabAt: () => undefined });
}

export interface WorkspaceTabsDeps {
  /** What a panel whose last tab leaves needs, asked for at that moment. */
  readonly context: () => Pick<
    TabPlaceContext,
    "workspace" | "dispatch" | "newTabId" | "tabDefaults" | "homeFolder"
  >;
  readonly stayed: (why: DetachFailure) => void;
}

/** The workspace as the owner of detached tabs. */
export function workspaceTabsOwner({ context, stayed }: WorkspaceTabsDeps): DetachedTabsOwner {
  const owns = (workspace: WorkspaceState, windowId: string) =>
    findDetached(workspace, windowId) !== undefined;
  const changed = (windowId: string, tab: DetachedTab) => {
    const kind = tabFromWindow(tab);
    if (kind !== undefined) context().dispatch({ type: "setDetachedKind", windowId, kind });
  };
  return {
    tab: (tabId) => {
      const tab = findTab(context().workspace, tabId);
      return tab === undefined ? undefined : tabForWindow(tab);
    },
    detached: (tabId, windowId) => {
      const now = context();
      now.dispatch({ type: "detachTab", tabId, windowId, ...lastTabReplacement(now, tabId) });
    },
    stayed: (_tabId, why) => stayed(why),
    changed,
    attach: (windowId, tab) => {
      changed(windowId, tab);
      context().dispatch({ type: "attachTab", windowId });
      return !owns(context().workspace, windowId);
    },
    closed: (windowId) => context().dispatch({ type: "closeDetached", windowId }),
    returned: () => context().dispatch({ type: "attachAll" }),
  };
}
