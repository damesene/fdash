/** What a tab showing a folder draws: the path row and the file list. */
import type { TabContent } from "../tab-content.ts";
import { FolderNeighbour } from "./folder-neighbour.tsx";
import { FolderPage } from "./folder-page.tsx";
import { FolderPanel } from "./folder-panel.tsx";
import { FolderPathRow } from "./folder-path-row.tsx";

export const FOLDER_CONTENT: TabContent = {
  Panel: FolderPanel,
  PathRow: FolderPathRow,
  Page: FolderPage,
  Neighbour: FolderNeighbour,
  Window: null,
  actionBar: true,
};
