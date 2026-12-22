import type { Platform } from "@fdash-app/web-core";
import type { PanelView } from "../panel/use-panel-view.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import { type FileActionEvents, useFileActions } from "./use-file-actions.ts";
import { useInlineRename } from "./use-inline-rename.ts";

/**
 * The file commands' dialogs (`useFileActions`) and the rename edited in its row on fine input
 * (`useInlineRename`, whose editor the shell frame gives every tab list).
 */
export function useFiles(
  platform: Platform,
  events: FileActionEvents,
  otherDialogOpen: boolean,
  store: WorkspaceStore,
  views: readonly [PanelView, PanelView],
) {
  const files = useFileActions(platform, events, otherDialogOpen);
  const inlineEditor = useInlineRename({ store, files, views });
  return { files, inlineEditor };
}
