/** What a tab showing a file in a plugin's viewer draws: a header and the place of the page. */
import type { TabContent } from "../tab-content.ts";
import { ViewerNeighbour, ViewerPage, ViewerPanel, ViewerWindow } from "./viewer-contents.tsx";

export const VIEWER_CONTENT: TabContent = {
  Panel: ViewerPanel,
  PathRow: null,
  Page: ViewerPage,
  Neighbour: ViewerNeighbour,
  Window: ViewerWindow,
  actionBar: false,
};
