import { formatSegmentDisplay } from "@fdash/contracts";
import type { ActionBarButton } from "@fdash/ui-kit";
import {
  actionBarItems,
  activeTab,
  type ClipboardContext,
  type ClipboardDraft,
  type CommandMenuKind,
  type CommandRegistry,
  inSelectionMode,
  type JobsContext,
  type Keymap,
  type MenuState,
  menuCommandIds,
  type TabMenuContext,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import { failureText } from "../features/errors/error-text.ts";
import type { CommandMenuItem } from "./command-menu.tsx";

/** What commands see: the file panels, the jobs, the clipboard and the tab menu's services. */
export type AppContext = JobsContext & ClipboardContext & TabMenuContext;

/** The menu or sheet the shell has open: a menu of commands, or the bookmarks dialog. */
export type ShellMenu = { readonly kind: CommandMenuKind } | { readonly kind: "bookmarks" };

/**
 * The header's notice: the latest one, else why the settings could not load, else the keys of the
 * user's keymap that are invalid.
 */
export function headerNotice(
  t: TFunction,
  notice: string | null,
  settingsError: unknown,
  keymap: Keymap,
): string | null {
  if (notice !== null) return notice;
  if (settingsError !== null) return t("settings.loadFailed", { message: failureText(t, settingsError) });
  if (keymap.invalid.length === 0) return null;
  return t("settings.invalidKeys", {
    keys: keymap.invalid.map(({ commandId, chord }) => `${chord} (${commandId})`).join(", "),
  });
}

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

/** What the menus need to know about the shell's state now. */
function menuState(registry: CommandRegistry<AppContext>, context: AppContext, hasDraft: boolean): MenuState {
  const tab = activeTab(context.workspace);
  return {
    selectionMode: inSelectionMode(tab),
    selectionCount: tab.selection.length,
    hasDraft,
    isEnabled: (id) => registry.isEnabled(id, context),
  };
}

/** Short labels for the buttons on the action bar itself. */
const BAR_LABELS: Readonly<Record<string, string>> = {
  "clipboard.copy": "actionBar.copy",
  "clipboard.cut": "actionBar.cut",
  "clipboard.paste": "actionBar.paste",
  "entry.delete": "actionBar.delete",
  "entry.rename": "actionBar.rename",
  "folder.create": "actionBar.newFolder",
};

/** The bottom action bar's buttons (brief 11.7 item 7); menus have the keys `menu:<name>`. */
export function actionBarButtons(
  t: TFunction,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
): readonly ActionBarButton[] {
  return actionBarItems(menuState(registry, context, hasDraft)).map((item) =>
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

/** The commands a menu lists (`menuCommandIds`, web-core), with their titles and whether they can run now. */
export function menuItems(
  t: TFunction,
  menu: CommandMenuKind,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
): readonly CommandMenuItem[] {
  const locked = activeTab(context.workspace).locked;
  return menuCommandIds(menu, menuState(registry, context, hasDraft)).map((commandId) => ({
    commandId,
    label:
      commandId === "tab.toggleLock"
        ? t(locked ? "tabMenu.unlock" : "tabMenu.lock")
        : t(registry.get(commandId)?.titleKey ?? commandId),
    enabled: registry.isEnabled(commandId, context),
  }));
}
