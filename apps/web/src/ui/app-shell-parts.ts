import { formatSegmentDisplay } from "@fdash/contracts";
import type { MenuAnchor, MenuItem } from "@fdash/ui-kit";
import {
  activeTab,
  type ClipboardContext,
  type ClipboardDraft,
  type CommandMenuKind,
  type CommandRegistry,
  commandIcon,
  commandTitle,
  inSelectionMode,
  type JobsContext,
  type Keymap,
  type MenuScope,
  type MenuState,
  menuEntries,
  type PluginCommandContext,
  pluginMenuCommandIds,
  type ShellCommandContext,
  type TabMenuContext,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import { failureText } from "../features/errors/error-text.ts";
import type { ActionBarState } from "../features/shell/use-action-bar.ts";
import { iconOf } from "./command-icon.ts";

/** What commands see: the file panels, the jobs, the clipboard, the tab menu's and the shell's services. */
export type AppContext = JobsContext &
  ClipboardContext &
  TabMenuContext &
  ShellCommandContext &
  PluginCommandContext;

/**
 * The menu or sheet the shell has open: a menu of commands (a popup at `anchor` on fine input;
 * the file menu acts on `scope`), the active panel's bookmark hotlist, or the bookmarks dialog.
 */
export type ShellMenu =
  | { readonly kind: CommandMenuKind; readonly anchor?: MenuAnchor; readonly scope?: MenuScope }
  | { readonly kind: "hotlist"; readonly anchor?: MenuAnchor }
  | { readonly kind: "bookmarks" };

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

/**
 * What a draft holds, as its card and row with the jobs name it: "Copy · a.txt", "Copy · 3 items"
 * or, for a cut, "Move · Alien.mkv" (owner decision 2026-12-20, MiXplorer).
 */
export function draftTitle(t: TFunction, draft: ClipboardDraft): string {
  const [only] = draft.sources;
  const what =
    draft.sources.length === 1 && only !== undefined
      ? formatSegmentDisplay(only.segments.at(-1) ?? only.rootId)
      : t("clipboard.items", { count: draft.sources.length });
  return t(draft.mode === "copy" ? "clipboard.copyDraft" : "clipboard.cutDraft", { what });
}

/** What the menus need to know about the shell's state now. */
export function menuState(
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
  actionBar: ActionBarState,
): MenuState {
  const tab = activeTab(context.workspace);
  return {
    selectionMode: inSelectionMode(tab),
    selectionCount: tab.selection.length,
    hasDraft,
    actionBar,
    isEnabled: (id) => registry.isEnabled(id, context),
    iconOf: (id) => commandIcon(registry.get(id)),
    pluginCommandIds: pluginMenuCommandIds(registry.all()),
  };
}

/**
 * The items a menu shows (`menuEntries`, web-core): titles, whether they can run now and the
 * keymap's shortcut hints.
 */
export function menuItems(
  t: TFunction,
  menu: CommandMenuKind,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
  keymap: Keymap,
  actionBar: ActionBarState,
): readonly MenuItem[] {
  const locked = activeTab(context.workspace).locked;
  return menuEntries(menu, menuState(registry, context, hasDraft, actionBar), keymap.chordsOf).map(
    (entry) => ({
      id: entry.commandId,
      label:
        entry.commandId === "tab.toggleLock"
          ? t(locked ? "tabMenu.unlock" : "tabMenu.lock")
          : commandTitle(t, registry.get(entry.commandId), entry.commandId),
      icon: iconOf({ icon: entry.icon }),
      disabled: !entry.enabled,
      ...(entry.shortcut === null ? {} : { shortcut: entry.shortcut }),
    }),
  );
}
