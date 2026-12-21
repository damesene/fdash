/** Prefix of the registry ids of plugin commands: `plugin.<plugin command id>`. */
const PLUGIN_COMMAND_PREFIX = "plugin.";

/** Registry id of a plugin's command. */
export function pluginCommandId(commandId: string): string {
  return `${PLUGIN_COMMAND_PREFIX}${commandId}`;
}

/**
 * Whether a registry id names a plugin's command, registered now or not (its plugin may be
 * disabled or uninstalled: the action bar still remembers where the user put it).
 */
export function isPluginCommandId(id: string): boolean {
  return id.startsWith(PLUGIN_COMMAND_PREFIX);
}
