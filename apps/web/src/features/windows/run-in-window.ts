import type { ErrorBody, PluginDto, VfsPathDto } from "@fdash-app/contracts";
import { opensTab } from "@fdash-app/web-core";
import type { TabPagesDeps } from "../viewers/use-tab-pages.ts";

/** Runs a command for a page in a window with one tab; one that opens a tab needs the panels. */
export function runInWindow(deps: {
  readonly plugins: readonly PluginDto[];
  readonly noPanels: () => ErrorBody;
  readonly invoke: (
    command: { readonly pluginId: string; readonly commandId: string },
    selection: readonly VfsPathDto[],
    mayOpen: () => boolean,
  ) => void;
}): TabPagesDeps["shell"]["runOnFile"] {
  return (pluginId, commandId, file, mayOpen) => {
    if (opensTab(deps.plugins, { pluginId, commandId })) return deps.noPanels();
    deps.invoke({ pluginId, commandId }, file === undefined ? [] : [file], mayOpen);
    return null;
  };
}
