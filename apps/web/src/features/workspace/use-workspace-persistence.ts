import { encodeWorkspaceLayout, type WorkspaceLayoutStore } from "@fdash-app/web-core";
import { useEffect } from "react";
import type { WorkspaceStore } from "./workspace-store.ts";

/**
 * Keeps the workspace on this device (brief 10.5): every change is handed to the store, which
 * writes the latest one after a short pause (`WorkspaceLayoutStore`). The page restores it on the
 * next load (`WorkspaceStore.restored`).
 */
export function useWorkspacePersistence(store: WorkspaceStore, layouts: WorkspaceLayoutStore): void {
  useEffect(
    () =>
      store.subscribe(() => {
        layouts.save(encodeWorkspaceLayout(store.getState(), store.tabDefaults));
      }),
    [store, layouts],
  );
}
