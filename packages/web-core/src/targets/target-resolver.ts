/**
 * Where a copy or move goes (brief 11.5). In the dual layout the target is the folder of the other
 * panel's active tab; in the single layout there is no visible "other side", so the answer is
 * "ask" (the app opens the folder picker). A target is never guessed silently: when the other
 * panel shows no folder (the roots overview) the answer is "ask" too.
 */
import type { VfsPathDto } from "@fdash-app/contracts";
import type { Layout } from "../layout/layout-policy.ts";
import {
  activeTab,
  listedFolder,
  type PanelIndex,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";

export type TransferTarget =
  | {
      readonly kind: "folder";
      readonly panel: PanelIndex;
      readonly tabId: string;
      readonly dir: VfsPathDto;
    }
  | { readonly kind: "ask"; readonly reason: "singleLayout" | "noFolderOpposite" };

export function resolveTransferTarget(workspace: WorkspaceState, layout: Layout): TransferTarget {
  if (layout === "single") return { kind: "ask", reason: "singleLayout" };
  const panel: PanelIndex = workspace.activePanel === 0 ? 1 : 0;
  const tab = activeTab(workspace, panel);
  const dir = listedFolder(tab);
  if (dir === null) return { kind: "ask", reason: "noFolderOpposite" };
  return { kind: "folder", panel, tabId: tab.id, dir };
}
