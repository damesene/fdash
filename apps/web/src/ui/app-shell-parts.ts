import { formatSegmentDisplay } from "@fdash/contracts";
import type { ActionBarButton } from "@fdash/ui-kit";
import {
  type ActionBarItem,
  actionBar,
  activeTab,
  type ClipboardContext,
  type ClipboardDraft,
  type CommandRegistry,
  inSelectionMode,
  type JobsContext,
  PATH_MENU_COMMAND_IDS,
  SORT_AND_VIEW_COMMAND_IDS,
  TAB_MENU_COMMAND_IDS,
  type TabMenuContext,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import type { CommandMenuItem } from "./command-menu.tsx";

/** What commands see: the file panels, the jobs, the clipboard and the tab menu's services. */
export type AppContext = JobsContext & ClipboardContext & TabMenuContext;

/** The menu or sheet the shell has open. */
export type ShellMenu =
  | { readonly kind: "tab" }
  | { readonly kind: "path" }
  | { readonly kind: "more" }
  | { readonly kind: "sortAndView" }
  | { readonly kind: "bookmarks" };

/** Names of the items listed in a clipboard draft's title. */
const LISTED = 2;

/** What a draft holds, e.g. "Copy: a.txt, b.txt" or "Cut: a.txt, b.txt and 3 more". */
export function draftTitle(t: TFunction, draft: ClipboardDraft): string {
  const names = draft.sources.map((path) => {
    const last = path.segments.at(-1);
    return last === undefined ? path.rootId : formatSegmentDisplay(last);
  });
  const shown = names.slice(0, LISTED).join(", ");
  const listed =
    names.length > LISTED ? t("clipboard.andMore", { names: shown, count: names.length - LISTED }) : shown;
  return t(draft.mode === "copy" ? "clipboard.copyDraft" : "clipboard.cutDraft", { names: listed });
}

/**
 * Commands the action bar's "More" menu may list: user actions, not cursor moves, tab jumps or
 * commands that need a target (a job, a draft, a tab set).
 */
const MORE_MENU_COMMAND_IDS: readonly string[] = [
  "file.copyTo",
  "file.moveTo",
  "clipboard.copy",
  "clipboard.cut",
  "clipboard.paste",
  "entry.rename",
  "entry.delete",
  "entry.download",
  "folder.create",
  "file.upload",
  "selection.all",
  "selection.clear",
  "navigate.parent",
  "navigate.back",
  "navigate.forward",
  "tab.new",
  "tab.close",
  "tab.duplicate",
  "tab.toggleLock",
  "tabSet.save",
  "bookmark.add",
  "bookmark.remove",
  "path.edit",
  "path.copy",
  "jobs.toggle",
];

/** Short labels for the buttons on the action bar itself. */
const BAR_LABELS: Readonly<Record<string, string>> = {
  "clipboard.copy": "actionBar.copy",
  "clipboard.cut": "actionBar.cut",
  "clipboard.paste": "actionBar.paste",
  "entry.delete": "actionBar.delete",
  "entry.rename": "actionBar.rename",
  "folder.create": "actionBar.newFolder",
};

function barItems(
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
): readonly ActionBarItem[] {
  const tab = activeTab(context.workspace);
  return actionBar({
    selectionMode: inSelectionMode(tab),
    selectionCount: tab.selection.length,
    hasDraft,
    enabledCommandIds: MORE_MENU_COMMAND_IDS.filter((id) => registry.isEnabled(id, context)),
  });
}

/** The bottom action bar's buttons (brief 11.7 item 7); menus have the keys `menu:<name>`. */
export function actionBarButtons(
  t: TFunction,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
): readonly ActionBarButton[] {
  return barItems(registry, context, hasDraft).map((item) =>
    item.kind === "command"
      ? { key: item.commandId, label: t(BAR_LABELS[item.commandId] ?? item.commandId), enabled: item.enabled }
      : {
          key: `menu:${item.menu}`,
          label: t(item.menu === "more" ? "actionBar.more" : "actionBar.sortAndView"),
          enabled: item.commandIds.length > 0,
          menu: true,
        },
  );
}

/** The commands a menu lists, with their titles and whether they can run now. */
export function menuItems(
  t: TFunction,
  menu: ShellMenu,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
): readonly CommandMenuItem[] {
  const ids =
    menu.kind === "tab"
      ? TAB_MENU_COMMAND_IDS
      : menu.kind === "path"
        ? PATH_MENU_COMMAND_IDS
        : menu.kind === "sortAndView"
          ? SORT_AND_VIEW_COMMAND_IDS
          : menu.kind === "more"
            ? barItems(registry, context, hasDraft).flatMap((item) =>
                item.kind === "menu" && item.menu === "more" ? item.commandIds : [],
              )
            : [];
  const locked = activeTab(context.workspace).locked;
  // Of "Bookmark this folder" and "Remove bookmark" only the one that applies is listed.
  const shown = ids.filter(
    (id) => !(id === "bookmark.add" || id === "bookmark.remove") || registry.isEnabled(id, context),
  );
  return shown.map((commandId) => ({
    commandId,
    label:
      commandId === "tab.toggleLock"
        ? t(locked ? "tabMenu.unlock" : "tabMenu.lock")
        : t(registry.get(commandId)?.titleKey ?? commandId),
    enabled: registry.isEnabled(commandId, context),
  }));
}
