import {
  evaluateWhen,
  type InvokePluginCommandRequestDto,
  type PluginDto,
  parseWhen,
  type WhenExpression,
  type WhenResult,
} from "@fdash/contracts";
import type { CommandVariant } from "../commands/command-look.ts";
import type { Command } from "../commands/command-registry.ts";
import { actionItems } from "../commands/file-commands.ts";
import { isPluginCommandId, pluginCommandId } from "../commands/plugin-command-id.ts";
import { type WhenContextSource, whenLookup } from "../commands/when-context.ts";
import { pluginCategories } from "../features/command-categories/index.ts";
import { activeTab } from "../workspace/workspace-state.ts";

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
 * Menus list a plugin command only while it is enabled (`menuCommandIds`), in its category's
 * submenu when it names one (`features/command-categories`).
 */
export function pluginCommands(plugins: readonly PluginDto[]): readonly PluginCommand[] {
  const enabled = plugins.filter((plugin) => plugin.status === "enabled");
  const categories = pluginCategories(enabled);
  return enabled.flatMap((plugin) =>
    plugin.commands.map((command): PluginCommand => {
      const when = command.when === undefined ? null : parseWhen(command.when);
      const category = command.category === undefined ? undefined : categories.get(command.category);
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
        ...(category === undefined ? {} : { category }),
        isEnabled: (context) =>
          context.invokePluginCommand !== undefined &&
          activeTab(context.workspace).location !== null &&
          holds(when, context),
        run: (context) => {
          const cwd = activeTab(context.workspace).location;
          context.invokePluginCommand?.({
            pluginId: plugin.id,
            commandId: command.id,
            request: {
              selection: actionItems(context).map((item) => item.path),
              ...(cwd === null ? {} : { cwd }),
              layout: context.layout ?? "dual",
            },
          });
        },
      };
    }),
  );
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
