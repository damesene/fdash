import type { DomainError, Result, VfsPath } from "@fdash/domain";
import type { PluginAction, PluginColumnValue, PluginCommandContext } from "../plugins.ts";

/**
 * Calls into plugin code running in plugin host processes. Draft for M5. The hosting strategy (one
 * process per plugin, or a shared host) is an adapter decision invisible to the core.
 *
 * Promises: every call has a timeout (from configuration) and fails with `PLUGIN_ERROR` on timeout,
 * crash or invalid response; plugin failures never throw into the core.
 */
export interface PluginGateway {
  invokeCommand(
    pluginId: string,
    commandId: string,
    context: PluginCommandContext,
  ): Promise<Result<PluginAction, DomainError>>;

  computeColumn(
    pluginId: string,
    columnId: string,
    paths: readonly VfsPath[],
  ): Promise<Result<readonly PluginColumnValue[], DomainError>>;
}
