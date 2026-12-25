import type { StoredWorkspaceLayout } from "../workspace/workspace-layout.ts";

/**
 * Per-device storage of the workspace (brief 10.5). Synchronous, so the first render shows the
 * restored tabs; an implementation that cannot read returns `undefined` and the workspace starts
 * fresh. Saving may be delayed (the browser adapter writes the latest value after a short pause).
 */
export interface WorkspaceLayoutStore {
  load(): unknown;
  save(layout: StoredWorkspaceLayout): void;
  /** Writes what was saved last at once: a tab went to another window or came back. */
  flush(): void;
}
