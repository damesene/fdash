/** What a tab with a page of a plugin's own draws: a header and the place of the page. */
import type { TabContent } from "../tab-content.ts";
import { PageNeighbour, PagePage, PagePanel, PageWindow } from "./page-contents.tsx";

export const PAGE_CONTENT: TabContent = {
  Panel: PagePanel,
  PathRow: null,
  Page: PagePage,
  Neighbour: PageNeighbour,
  Window: PageWindow,
  actionBar: false,
};
