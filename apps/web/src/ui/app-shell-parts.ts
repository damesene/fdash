import { formatSegmentDisplay } from "@fdash/contracts";
import type { MenuAnchor, MenuItem } from "@fdash/ui-kit";
import {
  activeTab,
  type BookmarkContext,
  type ClipboardContext,
  type ClipboardDraft,
  type CommandMenuKind,
  type CommandRegistry,
  commandLook,
  inSelectionMode,
  type JobsContext,
  type Keymap,
  lookTitle,
  type MenuScope,
  type MenuState,
  menuEntries,
  type PluginCommandContext,
  pluginMenuCommandIds,
  type ShellCommandContext,
  type StandingMessage,
  type StatusCommandContext,
  type TabMenuContext,
  whenLookup,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import { failureText } from "../features/errors/error-text.ts";
import type { ActionBarState } from "../features/shell/use-action-bar.ts";
import { iconOf } from "./command-icon.ts";

/** What commands see: the file panels, the jobs, the clipboard, the tab menu's and the shell's services. */
export type AppContext = JobsContext &
  ClipboardContext &
  TabMenuContext &
  BookmarkContext &
  ShellCommandContext &
  StatusCommandContext &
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
 * The status line's standing messages, shown while nothing was posted (web-core
 * `statusLineMessage`): reconnecting while live events do not arrive, why the settings could not
 * load, the keys of the user's keymap that are invalid.
 */
export function standingMessages(
  t: TFunction,
  connected: boolean,
  settings: { readonly isError: boolean; readonly error: unknown },
  keymap: Keymap,
): StandingMessage[] {
  const settingsError = settings.isError ? settings.error : null;
  return [
    ...(connected ? [] : [{ kind: "info" as const, text: t("app.reconnecting") }]),
    ...(settingsError === null
      ? []
      : [
          {
            kind: "error" as const,
            text: t("settings.loadFailed", { message: failureText(t, settingsError) }),
          },
        ]),
    ...(keymap.invalid.length === 0
      ? []
      : [
          {
            kind: "error" as const,
            text: t("settings.invalidKeys", {
              keys: keymap.invalid.map(({ commandId, chord }) => `${chord} (${commandId})`).join(", "),
            }),
          },
        ]),
  ];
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
  const lookup = whenLookup(context);
  return {
    selectionMode: inSelectionMode(tab),
    selectionCount: tab.selection.length,
    hasDraft,
    actionBar,
    isEnabled: (id) => registry.isEnabled(id, context),
    lookOf: (id) => commandLook(registry.get(id), id, lookup),
    pluginCommandIds: pluginMenuCommandIds(registry.all()),
  };
}

/**
 * The items a menu shows (`menuEntries`, web-core): titles and icons as the state selects them,
 * whether they can run now and the keymap's shortcut hints.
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
  return menuEntries(menu, menuState(registry, context, hasDraft, actionBar), keymap.chordsOf).map(
    (entry) => ({
      id: entry.commandId,
      label: lookTitle(t, entry.look),
      icon: iconOf(entry.look),
      disabled: !entry.enabled,
      ...(entry.shortcut === null ? {} : { shortcut: entry.shortcut }),
    }),
  );
}
