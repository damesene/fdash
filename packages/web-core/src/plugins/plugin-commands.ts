import {
  type ErrorBody,
  evaluateWhen,
  type InvokePluginCommandRequestDto,
  type PluginDto,
  type PluginPageDto,
  parseWhen,
  type VfsPathDto,
  type WhenExpression,
  type WhenResult,
} from "@fdash-app/contracts";
import type { CommandGroup } from "../commands/command-group.ts";
import type { CommandVariant } from "../commands/command-look.ts";
import type { Command } from "../commands/command-registry.ts";
import { type ActionItem, actionItems } from "../commands/file-commands.ts";
import { isPluginCommandId, pluginCommandId } from "../commands/plugin-command-id.ts";
import { type WhenContextSource, whenLookup } from "../commands/when-context.ts";
import { DEFAULT_INPUT } from "../layout/layout-policy.ts";
import type { PluginCommandGroups } from "../modules/core-module.ts";
import { ENABLED_MODULES } from "../modules/registry.ts";
import { type OpenPageContext, openPage } from "../tab-kinds/index.ts";
import { activeTab, folderOf, listedFolder } from "../workspace/workspace-state.ts";
import { PANEL_FULL } from "./frame-calls.ts";
import { fitsInput } from "./viewers.ts";

/**
 * A plugin command to run: which plugin, which of its commands, and what it applies to (the request
 * without the pointer, which the app knows).
 */
export interface PluginCall {
  readonly pluginId: string;
  /** The command id as the plugin declares it (`checksum.sha256`). */
  readonly commandId: string;
  readonly request: Omit<InvokePluginCommandRequestDto, "pointer">;
}

export interface PluginCommandContext extends WhenContextSource {
  /** Runs a plugin command in the core and shows its outcome; without it plugin commands are disabled. */
  readonly invokePluginCommand?: (call: PluginCall) => void;
}

/** A registered plugin command, with where its plugin wants it shown (brief 8.6). */
export interface PluginCommand extends Command<PluginCommandContext> {
  readonly placements: readonly PluginDto["commands"][number]["placements"][number][];
}

/**
 * The commands of the enabled plugins (brief 8.6), as registry commands: titled with the plugin's
 * own text (not translated) and icon (else the generic one) with the plugin badge, their variants
 * (a variant whose clause does not parse is left out), enabled in a folder where the plugin's
 * `when` clause holds (ADR-0025; a clause that does not parse never holds, though the core already
 * refuses such a plugin). They act on the selection, else the cursor row, like the file commands.
 * Menus list a plugin command only while it is enabled (`menuCommandIds`), in its group's submenu
 * when a module puts it in one (`groupers`, the modules' `pluginCommandGroups`; the first wins).
 * A command that names a page opens it in a tab with what it acts on (ADR-0038), without the core, and
 * is disabled where the page does not support the input.
 */
export function pluginCommands(
  plugins: readonly PluginDto[],
  groupers: readonly PluginCommandGroups[] = ENABLED_MODULES.pluginCommandGroups,
): readonly PluginCommand[] {
  const enabled = plugins.filter((plugin) => plugin.status === "enabled");
  const groups = groupers.map((grouper) => grouper(enabled));
  const groupOf = (commandId: string): CommandGroup | undefined =>
    groups.map((byCommand) => byCommand.get(commandId)).find((group) => group !== undefined);
  return enabled.flatMap((plugin) =>
    plugin.commands.map((command): PluginCommand => {
      const when = command.when === undefined ? null : parseWhen(command.when);
      const group = groupOf(command.id);
      const page = ownPage(plugin, command.page);
      return {
        id: pluginCommandId(command.id),
        titleKey: command.id,
        title: command.title,
        fromPlugin: true,
        ...(command.iconSvg === undefined ? {} : { iconSvg: command.iconSvg }),
        variants: (command.variants ?? []).flatMap((variant): CommandVariant[] => {
          const parsed = parseWhen(variant.when);
          if (!parsed.ok) return [];
          return [
            {
              when: parsed.value,
              ...(variant.title === undefined ? {} : { title: variant.title }),
              ...(variant.iconSvg === undefined ? {} : { iconSvg: variant.iconSvg }),
            },
          ];
        }),
        placements: command.placements,
        ...(group === undefined ? {} : { group }),
        isEnabled: (context) =>
          (page === undefined
            ? context.invokePluginCommand !== undefined
            : fitsInput(page, context.input ?? DEFAULT_INPUT)) &&
          listedFolder(activeTab(context.workspace)) !== null &&
          holds(when, context),
        run: (context) => {
          const cwd = listedFolder(activeTab(context.workspace));
          runPluginCommand(
            context,
            plugins,
            { pluginId: plugin.id, commandId: command.id },
            actionItems(context),
            cwd,
          );
        },
      };
    }),
  );
}

/**
 * Runs a plugin's command on `items`, from a menu or from a page of the plugin: opens the page the command
 * names, else asks the core. Answers why it did not run, `null` when it did; a full panel was then told to the
 * user. `cwd` is the folder listed, `null` when the active tab lists none.
 */
export function runPluginCommand(
  context: PluginCommandContext & OpenPageContext,
  plugins: readonly PluginDto[],
  { pluginId, commandId }: Pick<PluginCall, "pluginId" | "commandId">,
  items: readonly ActionItem[],
  cwd: VfsPathDto | null,
): ErrorBody | null {
  const plugin = plugins.find((each) => each.id === pluginId);
  const command = plugin?.commands.find((each) => each.id === commandId);
  const page = plugin === undefined ? undefined : ownPage(plugin, command?.page);
  if (page === undefined) {
    context.invokePluginCommand?.({
      pluginId,
      commandId,
      request: {
        selection: items.map((item) => item.path),
        ...(cwd === null ? {} : { cwd }),
        layout: context.layout ?? "dual",
      },
    });
    return null;
  }
  const folder = cwd ?? folderOf(activeTab(context.workspace));
  if (folder === null || !fitsInput(page, context.input ?? DEFAULT_INPUT))
    return { code: "UNSUPPORTED", message: `The page '${page.title}' cannot be shown here` };
  const opened = openPage(context, { pageId: page.id, title: page.title, folder, files: items });
  return opened ? null : PANEL_FULL;
}

/** Whether a plugin's command opens a tab, which needs the panels ({@link runPluginCommand}). */
export function opensTab(
  plugins: readonly PluginDto[],
  { pluginId, commandId }: Pick<PluginCall, "pluginId" | "commandId">,
): boolean {
  const plugin = plugins.find((each) => each.id === pluginId);
  const command = plugin?.commands.find((each) => each.id === commandId);
  return plugin !== undefined && ownPage(plugin, command?.page) !== undefined;
}

/** What a command opens in a tab: a page, or a screen, which fdash draws for every input. */
function ownPage(
  { pages = [], screens = [] }: PluginDto,
  id: string | undefined,
): Pick<PluginPageDto, "id" | "title" | "mobile"> | undefined {
  const screen = screens.find((each) => each.id === id);
  return screen === undefined ? pages.find((each) => each.id === id) : { ...screen, mobile: true };
}

/** Whether a plugin's clause holds; no clause always does. */
function holds(when: WhenResult<WhenExpression> | null, context: PluginCommandContext): boolean {
  if (when === null) return true;
  return when.ok && evaluateWhen(when.value, whenLookup(context));
}

/**
 * Registry ids of the plugin commands a menu of file actions lists (placement `contextMenu`), from
 * every registered command.
 */
export function pluginMenuCommandIds(commands: readonly { readonly id: string }[]): readonly string[] {
  return commands
    .filter((command) => isPluginCommand(command) && command.placements.includes("contextMenu"))
    .map((command) => command.id);
}

/**
 * Registry ids of the plugin commands the user may put on the phone's action bar (owner
 * 2026-12-21, the "Action bar" settings page): those placed in menus of file actions
 * (`contextMenu`) or on a toolbar (`toolbar`), the places a bar of file actions stands for.
 */
export function pluginBarCommandIds(commands: readonly { readonly id: string }[]): readonly string[] {
  return commands
    .filter(
      (command) =>
        isPluginCommand(command) &&
        (command.placements.includes("contextMenu") || command.placements.includes("toolbar")),
    )
    .map((command) => command.id);
}

function isPluginCommand(command: { readonly id: string }): command is PluginCommand {
  return isPluginCommandId(command.id) && "placements" in command;
}
