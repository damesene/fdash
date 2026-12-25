import type { MenuAnchor, MenuItem } from "@fdash-app/ui-kit";
import {
  activeFolder,
  type ClipboardContext,
  type CommandLook,
  type CommandMenuKind,
  type CommandRegistry,
  commandLook,
  type InputMode,
  inSelectionMode,
  type JobsContext,
  type Keymap,
  lookTitle,
  type MenuCommandEntry,
  type MenuScope,
  type MenuState,
  menuAttention,
  menuEntries,
  type PluginCommandContext,
  pluginMenuCommandIds,
  type ShellCommandContext,
  type StandingMessage,
  type StatusCommandContext,
  selectionSummary,
  type TabMenuContext,
  type ViewerCommandContext,
  type WorkspaceState,
  whenLookup,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { failureText } from "../features/errors/error-text.ts";
import type { PanelView } from "../features/panel/use-panel-view.ts";
import type { ActionBarState } from "../features/shell/use-action-bar.ts";
import { iconOf } from "./command-icon.ts";

/** What commands see: the file panels, the jobs, the clipboard, the tab menu's and the shell's services. */
export type AppContext = JobsContext &
  ClipboardContext &
  TabMenuContext &
  ShellCommandContext &
  StatusCommandContext &
  PluginCommandContext &
  ViewerCommandContext & {
    /** Always known in the app: `decideInput` decided it. */
    readonly input: InputMode;
  };

/**
 * The menu or sheet the shell has open: a menu of commands (a popup at `anchor` on fine input;
 * the file menu acts on `scope`) or the places view in a dialog.
 */
export type ShellMenu =
  | { readonly kind: CommandMenuKind; readonly anchor?: MenuAnchor; readonly scope?: MenuScope }
  | { readonly kind: "places" };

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

/** What the menus need to know about the shell's state now. */
export function menuState(
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
  actionBar: ActionBarState,
): MenuState {
  const folder = activeFolder(context.workspace);
  const lookup = whenLookup(context);
  return {
    selectionMode: inSelectionMode(folder),
    selectionCount: folder?.selection.length ?? 0,
    hasDraft,
    actionBar,
    isEnabled: (id) => registry.isEnabled(id, context),
    lookOf: (id) => commandLook(registry.get(id), id, lookup),
    pluginCommandIds: pluginMenuCommandIds(registry.all()),
    groupOf: (id) => registry.get(id)?.group,
    attentionOf: (id) => registry.get(id)?.attention?.(context),
  };
}

/** What waits behind the app menu's commands, translated: the logo shows a dot (brief 11.11). */
export function appMenuAttention(
  t: TFunction,
  registry: CommandRegistry<AppContext>,
  context: AppContext,
  hasDraft: boolean,
  actionBar: ActionBarState,
): string | undefined {
  const key = menuAttention("app", menuState(registry, context, hasDraft, actionBar));
  return key === undefined ? undefined : t(key);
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
  const item = (entry: MenuCommandEntry): MenuItem => ({
    id: entry.commandId,
    label: lookTitle(t, entry.look),
    icon: iconOf(entry.look),
    disabled: !entry.enabled,
    ...(entry.shortcut === null ? {} : { shortcut: entry.shortcut }),
    ...(entry.separatorBefore === true ? { separatorBefore: true } : {}),
    ...(entry.attention === undefined ? {} : { attention: t(entry.attention) }),
  });
  const state = {
    ...menuState(registry, context, hasDraft, actionBar),
    titleOf: (look: CommandLook) => lookTitle(t, look),
  };
  return menuEntries(menu, state, keymap.chordsOf).map((entry) =>
    entry.kind === "command"
      ? item(entry)
      : {
          id: `group:${entry.id}`,
          label: lookTitle(t, entry.look),
          icon: iconOf(entry.look),
          children: entry.children.map(item),
          ...(entry.separatorBefore === true ? { separatorBefore: true } : {}),
        },
  );
}

/** The count and size of the shown tab's selection for the bar, or null when nothing is selected. */
export function shownSelectionSummary(
  workspace: WorkspaceState,
  views: readonly [PanelView, PanelView],
): { readonly count: number; readonly bytes: number } | null {
  const selection = activeFolder(workspace)?.selection ?? [];
  return selection.length === 0 ? null : selectionSummary(views[workspace.activePanel].rows, selection);
}
