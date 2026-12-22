import type { DomainError } from "@fdash-app/domain";
import type { PluginView } from "../plugins.ts";
import type { PendingPluginChange } from "../ports/plugin-package-manager.ts";
import type { CatalogEntry } from "./plugin-catalog.ts";

/**
 * The catalog with the changes staged for the next start (brief 8.4): each plugin shows its
 * pending change and, when applying it at the last start failed, the error. A new plugin whose
 * installation is staged is listed as well, `disabled` and marked `staged`: nothing of it runs or
 * is shown before the restart. Entries of an earlier call (`staged` ones, old pending fields) are
 * replaced, so the function can be applied again after every change.
 */
export function withPendingChanges(
  entries: readonly CatalogEntry[],
  pending: readonly PendingPluginChange[],
  errors: ReadonlyMap<string, DomainError>,
): readonly CatalogEntry[] {
  const changeOf = new Map(pending.map((change) => [change.pluginId, change]));
  const result: CatalogEntry[] = entries
    .filter((entry) => entry.staged !== true)
    .map((entry) => ({ ...entry, view: withChange(entry.view, changeOf.get(entry.view.id), errors) }));
  for (const change of pending) {
    if (change.manifest === undefined || result.some((entry) => entry.view.id === change.pluginId)) continue;
    const { manifest } = change;
    const view: PluginView = {
      id: manifest.id,
      version: manifest.version,
      source: "installed",
      status: "disabled",
      name: manifest.name,
      ...(manifest.description === undefined ? {} : { description: manifest.description }),
      permissions: manifest.permissions,
      commands: [],
      categories: [],
      capabilities: [],
      viewers: [],
      fileTypes: [],
      downloads: [],
      vfsProviders: [],
      columns: [],
      renditions: [],
    };
    result.push({ location: "", staged: true, view: withChange(view, change, errors) });
  }
  return result;
}

function withChange(
  view: PluginView,
  change: PendingPluginChange | undefined,
  errors: ReadonlyMap<string, DomainError>,
): PluginView {
  const { pending: _pending, pendingError: _error, ...rest } = view;
  if (change === undefined) return rest;
  const error = errors.get(view.id);
  return { ...rest, pending: change.change, ...(error === undefined ? {} : { pendingError: error }) };
}
