import {
  type DomainError,
  domainError,
  err,
  ok,
  type Result,
  type UserIdentity,
  type VfsPath,
} from "@fdash-app/domain";
import type { PluginColumnDeclaration, PluginView } from "../plugins.ts";
import type { PluginColumnEntry } from "../ports/plugin-host-pool.ts";
import type { PluginCaller } from "./plugin-commands.ts";
import { type ReadDeps, readableProvider } from "./read-access.ts";

/** A cell of a plugin column: text, a number (a date is milliseconds since the epoch), or none. */
export type PluginColumnValue = string | number | null;

/** The most entries one request computes (a screen of rows and a margin). */
export const MAX_COLUMN_BATCH = 200;
/** Values kept, across plugins and columns; the oldest go first. */
const CACHE_SIZE = 10_000;

export interface PluginColumnDeps extends ReadDeps {
  readonly plugins: { get(id: string): Promise<Result<PluginView, DomainError>> };
  readonly pluginHosts: PluginCaller;
}

/**
 * Values of a plugin's column for entries of the details list (brief 8.6, m5-plan item 10): the
 * client asks for the rows it shows, in batches, and never waits for them to show the listing.
 * Each path is read-checked and stated; values are cached by caller, plugin version, column, path,
 * size and modification time, so only new or changed entries reach the plugin, in one call within
 * the plugin call timeout. The caller is part of the key because the plugin computes as the caller
 * (its `user` store, the caller's settings): one user's value is never shown to another (M5-30). A value that does not fit the column's type is shown as none.
 */
export class ComputePluginColumn {
  readonly #deps: PluginColumnDeps;
  readonly #cache = new Map<string, PluginColumnValue>();

  constructor(deps: PluginColumnDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    pluginId: string,
    columnId: string,
    paths: readonly VfsPath[],
  ): Promise<Result<readonly PluginColumnValue[], DomainError>> {
    const allowed = await this.#deps.access.check(identity, "control", { kind: "plugin", pluginId });
    if (!allowed.ok) return allowed;
    if (paths.length > MAX_COLUMN_BATCH) {
      return err(domainError("VALIDATION_ERROR", `At most ${MAX_COLUMN_BATCH} entries at once`, {}));
    }
    const plugin = await this.#deps.plugins.get(pluginId);
    if (!plugin.ok) return plugin;
    const column = plugin.value.columns.find((candidate) => candidate.id === columnId);
    if (column === undefined) {
      return err(domainError("NOT_FOUND", `Plugin '${pluginId}' has no column '${columnId}'`, { pluginId }));
    }
    if (plugin.value.status !== "enabled") {
      return err(domainError("PLUGIN_ERROR", `Plugin '${pluginId}' is not enabled`, { pluginId }));
    }
    const entries: PluginColumnEntry[] = [];
    for (const path of paths) {
      const provider = await readableProvider(this.#deps, identity, path);
      if (!provider.ok) return provider;
      const entry = await provider.value.stat(path);
      if (!entry.ok) return entry;
      const { kind, size, mtimeMs } = entry.value;
      entries.push({ path, kind, mtimeMs, ...(size === undefined ? {} : { size }) });
    }
    const keyOf = (entry: PluginColumnEntry) =>
      JSON.stringify([
        identity.id,
        pluginId,
        plugin.value.version,
        columnId,
        entry.path.toString(),
        entry.size,
        entry.mtimeMs,
      ]);
    const missing = entries.filter((entry) => !this.#cache.has(keyOf(entry)));
    if (missing.length > 0) {
      const computed = await this.#deps.pluginHosts.call(
        pluginId,
        { method: "columns.compute", columnId, entries: missing },
        identity,
      );
      if (!computed.ok) return computed;
      if (computed.value.length !== missing.length) {
        return err(
          domainError(
            "PLUGIN_ERROR",
            `Plugin '${pluginId}' answered ${computed.value.length} values for ${missing.length} entries`,
            { pluginId },
          ),
        );
      }
      missing.forEach((entry, index) => {
        this.#remember(keyOf(entry), cellOf(column, computed.value[index]));
      });
    }
    return ok(entries.map((entry) => this.#cache.get(keyOf(entry)) ?? null));
  }

  #remember(key: string, value: PluginColumnValue): void {
    this.#cache.delete(key);
    this.#cache.set(key, value);
    if (this.#cache.size > CACHE_SIZE) {
      const oldest = this.#cache.keys().next();
      if (oldest.done !== true) this.#cache.delete(oldest.value);
    }
  }
}

/** A plugin's value as a cell of the column's type; anything else is none. */
function cellOf(column: PluginColumnDeclaration, value: unknown): PluginColumnValue {
  switch (column.type) {
    case "number":
    case "date":
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    case "text":
    case "badge":
      return typeof value === "string" ? value.slice(0, 200) : null;
  }
}
