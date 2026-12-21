import type { InvokePluginCommandRequestDto, PluginDto } from "@fdash/contracts";
import type { Command } from "../commands/command-registry.ts";
import { actionItems, type FileContext } from "../commands/file-commands.ts";
import { activeTab } from "../workspace/workspace-state.ts";

/** Prefix of the registry ids of plugin commands: `plugin.<plugin command id>`. */
const PLUGIN_COMMAND_PREFIX = "plugin.";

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

export interface PluginCommandContext extends FileContext {
  /** Runs a plugin command in the core and shows its outcome; without it plugin commands are disabled. */
  readonly invokePluginCommand?: (call: PluginCall) => void;
}

/** A registered plugin command, with where its plugin wants it shown (brief 8.6). */
export interface PluginCommand extends Command<PluginCommandContext> {
  readonly placements: readonly PluginDto["commands"][number]["placements"][number][];
}

/** Registry id of a plugin's command. */
export function pluginCommandId(commandId: string): string {
  return `${PLUGIN_COMMAND_PREFIX}${commandId}`;
}

/**
 * The commands of the enabled plugins (brief 8.6), as registry commands: titled with the plugin's
 * own text (not translated), shown with the generic icon, enabled in a folder. They act on the
 * selection, else the cursor row, like the file commands. The plugin's `when` condition is not
 * evaluated yet (decisions-log, M5).
 */
export function pluginCommands(plugins: readonly PluginDto[]): readonly PluginCommand[] {
  return plugins
    .filter((plugin) => plugin.status === "enabled")
    .flatMap((plugin) =>
      plugin.commands.map(
        (command): PluginCommand => ({
          id: pluginCommandId(command.id),
          titleKey: command.id,
          title: command.title,
          placements: command.placements,
          isEnabled: (context) =>
            context.invokePluginCommand !== undefined && activeTab(context.workspace).location !== null,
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
        }),
      ),
    );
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

function isPluginCommand(command: { readonly id: string }): command is PluginCommand {
  return command.id.startsWith(PLUGIN_COMMAND_PREFIX) && "placements" in command;
}
