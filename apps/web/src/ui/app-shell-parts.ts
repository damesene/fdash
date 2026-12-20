import { formatSegmentDisplay } from "@fdash/contracts";
import type { ActionBarButton, IconName, MenuAnchor, MenuItem } from "@fdash/ui-kit";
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
  type ShellCommandContext,
  type TabMenuContext,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import { failureText } from "../features/errors/error-text.ts";

/** What commands see: the file panels, the jobs, the clipboard, the tab menu's and the shell's services. */
export type AppContext = JobsContext & ClipboardContext & TabMenuContext & ShellCommandContext;

/**
 * The menu or sheet the shell has open: a menu of commands (opened as a dropdown at `anchor` on
 * fine input when it has one), or the bookmarks dialog.
 */
export type ShellMenu =
  { readonly kind: CommandMenuKind; readonly anchor?: MenuAnchor } | { readonly kind: "bookmarks" };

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

/** The icon of each command and menu the action bar can show (labels are the command titles). */
const BAR_ICONS: Readonly<Record<string, IconName>> = {
  "clipboard.copy": "copy",
  "clipboard.cut": "cut",
  "clipboard.paste": "paste",
  "entry.delete": "delete",
  "entry.rename": "rename",
  "folder.create": "newFolder",
  "selection.all": "selectAll",
  "selection.info": "info",
  "view.refresh": "refresh",
  "view.toggleHidden": "view",
  "menu:sort": "sort",
  "menu:more": "more",
};

/** The bottom action bar's buttons (brief 11.7 item 7); menus have the keys `menu:<name>`. */
export function actionBarButtons(
  t: TFunction,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
): readonly ActionBarButton[] {
  return actionBarItems(menuState(registry, context, hasDraft)).flatMap((item): ActionBarButton[] => {
    if (item.kind === "command") {
      return [
        {
          key: item.commandId,
          label: t(registry.get(item.commandId)?.titleKey ?? item.commandId),
          icon: BAR_ICONS[item.commandId] ?? "more",
          enabled: item.enabled,
        },
      ];
    }
    // The selection menu opens from the selected count, not from a button of its own.
    if (item.menu === "selection") return [];
    const key = `menu:${item.menu}`;
    return [
      {
        key,
        label: t(`menus.${item.menu}`),
        icon: BAR_ICONS[key] ?? "more",
        enabled: item.commandIds.length > 0,
        menu: true,
      },
    ];
  });
}

/** The commands a menu lists (`menuCommandIds`, web-core), with their titles and whether they can run now. */
export function menuItems(
  t: TFunction,
  menu: CommandMenuKind,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
): readonly MenuItem[] {
  const locked = activeTab(context.workspace).locked;
  return menuCommandIds(menu, menuState(registry, context, hasDraft)).map((commandId) => ({
    id: commandId,
    label:
      commandId === "tab.toggleLock"
        ? t(locked ? "tabMenu.unlock" : "tabMenu.lock")
        : t(registry.get(commandId)?.titleKey ?? commandId),
    disabled: !registry.isEnabled(commandId, context),
  }));
}
