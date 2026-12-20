import type { DomainError, Result, VfsPath } from "@fdash/domain";
import type { PluginAction, PluginColumnValue, PluginCommandContext } from "../plugins.ts";

/**
 * Calls into plugin code, as use cases see it. Draft for M5. Implemented in the application layer by
 * the plugin coordinator (ADR-0011), which activates plugins lazily through `PluginHostPool`, counts
 * crashes and disables failing plugins. The hosting strategy (one process per plugin, or a shared
 * host) is a `PluginHostPool` adapter decision invisible to use cases.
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
