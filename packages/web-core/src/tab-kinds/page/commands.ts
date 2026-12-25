import type { BrowseContext } from "../../commands/browse-context.ts";
import type { Command } from "../../commands/command-registry.ts";
import { activeTab } from "../../workspace/workspace-state.ts";
import { closeOrGoBack, goBack } from "../go-back.ts";
import { pageData } from "./page-kind.ts";

const onPage = ({ workspace }: BrowseContext): boolean => pageData(activeTab(workspace)) !== undefined;

/** The commands of the active tab when it is a plugin's page. */
export const PAGE_TAB_COMMANDS: readonly Command<BrowseContext>[] = [
  {
    // The header's Close. A locked page is left, not closed.
    id: "page.close",
    titleKey: "commands.page.close",
    icon: "dismiss",
    isEnabled: onPage,
    run: closeOrGoBack,
  },
  {
    // Back: to the tab it was opened from. The page stays open, its work may not be done.
    id: "page.back",
    titleKey: "commands.page.back",
    icon: "back",
    isEnabled: onPage,
    run: goBack,
  },
];
