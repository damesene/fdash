import type { PluginDto } from "@fdash-app/contracts";
import {
  type CommandRegistry,
  newlyAutoDisabled,
  pluginCommands,
  pluginMenuCommandIds,
} from "@fdash-app/web-core";
import { useEffect, useMemo, useRef } from "react";
import type { AppContext } from "../../ui/app-shell-parts.ts";
import { usePluginList } from "./use-plugin-list.ts";
import { type PluginOutcomeDeps, usePluginOutcomes } from "./use-plugin-outcomes.ts";

const NO_PLUGINS: readonly PluginDto[] = [];

export interface PluginDeps extends PluginOutcomeDeps {
  readonly registry: CommandRegistry<AppContext>;
}

/** The enabled plugins' commands in the registry and the menus, and what they lead to (`usePluginOutcomes`). */
export function usePlugins(deps: PluginDeps) {
  const { t, registry, setNotice } = deps;
  const query = usePluginList();
  const commands = useMemo(() => pluginCommands(query.data ?? []), [query.data]);
  // Brief 8.10: a plugin the core disabled after repeated crashes is announced once.
  const known = useRef<readonly PluginDto[] | undefined>(undefined);
  useEffect(() => {
    if (query.data === undefined) return;
    for (const plugin of newlyAutoDisabled(known.current, query.data)) {
      setNotice(t("plugins.autoDisabled", { name: plugin.name }), "error");
    }
    known.current = query.data;
  }, [query.data, setNotice, t]);
  useEffect(() => {
    const unregister = commands.map((command) => registry.register(command));
    return () => {
      for (const remove of unregister) remove();
    };
  }, [commands, registry]);
  const outcomes = usePluginOutcomes(deps);
  return {
    ...outcomes,
    /** The installed plugins (their viewers and file types too); empty until they are known. */
    list: query.data ?? NO_PLUGINS,
    loaded: query.data !== undefined,
    menuCommandIds: useMemo(() => pluginMenuCommandIds(commands), [commands]),
  };
}
