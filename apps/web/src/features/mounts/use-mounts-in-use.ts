import { type CoreClient, mountsInUse } from "@fdash-app/web-core";
import { useEffect } from "react";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

/**
 * Keeps the core's mounts in step with the tabs (brief 5.3): the locations inside archives that
 * tabs show are reported (`mounts.inUse`) whenever they change, and when the core closes mounts
 * (`mounts.closed`: the plugin was disabled, the archive changed) the tabs in them move to the
 * folder holding the archive.
 */
export function useMountsInUse(store: WorkspaceStore, client: CoreClient): void {
  useEffect(() => {
    let reported = "[]";
    const report = () => {
      const paths = mountsInUse(store.getState());
      const key = JSON.stringify(paths);
      if (key === reported) return;
      reported = key;
      client.reportMountsInUse(paths);
    };
    report();
    const stopStore = store.subscribe(report);
    const stopEvents = client.subscribe((signal) => {
      if (signal.type === "event" && signal.message.type === "mounts.closed") {
        store.dispatch({ type: "leaveMounts", roots: signal.message.payload.roots });
      }
    });
    return () => {
      stopStore();
      stopEvents();
    };
  }, [store, client]);
}
