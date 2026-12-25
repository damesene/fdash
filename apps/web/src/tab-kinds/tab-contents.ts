/**
 * The one list of what each kind of tab draws: the apps/web half of web-core's `TAB_KINDS`, under
 * the same ids (`tab-contents.test.ts`).
 */
import type { TabState } from "@fdash-app/web-core";
import { FOLDER_CONTENT } from "./folder/index.ts";
import { PAGE_CONTENT } from "./page/index.ts";
import type { TabContent } from "./tab-content.ts";
import { VIEWER_CONTENT } from "./viewer/index.ts";

export const TAB_CONTENTS: Readonly<Record<string, TabContent>> = {
  folder: FOLDER_CONTENT,
  viewer: VIEWER_CONTENT,
  page: PAGE_CONTENT,
};

export function contentOf(tab: TabState): TabContent {
  const content = TAB_CONTENTS[tab.kindId];
  if (content === undefined) throw new Error(`No content for tab kind '${tab.kindId}'`);
  return content;
}
