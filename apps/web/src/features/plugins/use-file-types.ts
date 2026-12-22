import type { PluginDto } from "@fdash-app/contracts";
import { type FileTypeTable, fileTypeTable } from "@fdash-app/web-core";
import { useMemo } from "react";
import { usePluginList } from "./use-plugin-list.ts";

const NO_PLUGINS: readonly PluginDto[] = [];

/**
 * The file types of the enabled plugins (OQ-7), for the list's icons and the Info sheet; until the
 * plugins are known every file shows the generic icon.
 */
export function useFileTypes(): FileTypeTable {
  const plugins = usePluginList().data ?? NO_PLUGINS;
  return useMemo(() => fileTypeTable(plugins), [plugins]);
}
