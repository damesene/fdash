import { type FolderData, folderData, type TabState } from "../workspace/workspace-state.ts";

/** What a tab knows of its folder, for tests on tabs that show one; throws for any other tab. */
export function folderIn(tab: TabState | undefined): FolderData {
  const folder = tab === undefined ? undefined : folderData(tab);
  if (folder === undefined) throw new Error("Expected a tab showing a folder");
  return folder;
}
