import { failPlugin, type Plugin, type PluginId, type PluginStatus } from "@fdash-app/domain";
import { PLUGIN_COMMAND_PLACEMENTS, type PluginColumnDeclaration, type PluginView } from "../plugins.ts";
import type { DiscoveredPlugin } from "../ports/plugin-discovery.ts";
import type { PluginStateRecord } from "../ports/plugin-state-repository.ts";
import { checkManifest, type PluginHostOffer } from "./check-manifest.ts";
import type { PluginManifestInfo } from "./plugin-manifest.ts";

/** A plugin the manager knows: what is listed, plus what the core needs to run it. */
export interface CatalogEntry {
  readonly view: PluginView;
  /** Absent for a package whose manifest could not be read. */
  readonly manifest?: PluginManifestInfo;
  readonly location: string;
  /** A new plugin whose installation waits for the next start: listed, never run (brief 8.4). */
  readonly staged?: boolean;
}

const NO_PERMISSIONS = { fs: "none", network: [] } as const;

/**
 * Combines the packages found at startup with the stored state (pure): a package that cannot run
 * is `failed` with the first problem as its reason; otherwise the stored choice applies (no record:
 * enabled). A built-in plugin wins over an installed one with the same id, which then fails.
 */
export function buildCatalog(
  discovered: readonly DiscoveredPlugin[],
  states: readonly PluginStateRecord[],
  offer: PluginHostOffer,
): readonly CatalogEntry[] {
  const stateOf = new Map(states.map((state) => [state.id, state]));
  const builtinIds = new Set(
    discovered.filter((found) => found.source === "builtin").map((found) => idOf(found)),
  );
  const entries: CatalogEntry[] = [];
  const seen = new Set<string>();
  for (const found of discovered) {
    const id = idOf(found);
    const duplicate = seen.has(id);
    seen.add(id);
    if (found.kind === "invalid") {
      entries.push({
        location: found.location,
        view: {
          id: id as PluginId,
          name: id,
          version: found.version ?? "unknown",
          source: found.source,
          status: "failed",
          reason: found.problem.message,
          permissions: NO_PERMISSIONS,
          commands: [],
          categories: [],
          capabilities: [],
          viewers: [],
          fileTypes: [],
          downloads: [],
          vfsProviders: [],
          columns: [],
          renditions: [],
        },
      });
      continue;
    }
    const { manifest } = found;
    const plugin: Plugin = {
      id: manifest.id,
      version: manifest.version,
      source: found.source,
      ...statusFrom(stateOf.get(id)),
    };
    const problems =
      duplicate || (found.source === "installed" && builtinIds.has(id))
        ? [`the id '${id}' belongs to a built-in plugin`]
        : checkManifest(manifest, offer);
    const checked = problems[0] === undefined ? plugin : failPlugin(plugin, problems[0]);
    entries.push({
      location: found.location,
      manifest,
      view: {
        ...checked,
        name: manifest.name,
        ...(manifest.description === undefined ? {} : { description: manifest.description }),
        permissions: manifest.permissions,
        capabilities: [...manifest.capabilities.requires, ...manifest.capabilities.uses],
        commands: manifest.contributes.commands.map((command) => ({
          id: command.id,
          title: command.title,
          placements: PLUGIN_COMMAND_PLACEMENTS.filter((placement) => command.placements.includes(placement)),
          keys: command.keys,
          ...(command.when === undefined ? {} : { when: command.when }),
          ...(command.iconSvg === undefined ? {} : { iconSvg: command.iconSvg }),
          variants: command.variants.map((variant) => ({
            when: variant.when,
            ...(variant.title === undefined ? {} : { title: variant.title }),
            ...(variant.iconSvg === undefined ? {} : { iconSvg: variant.iconSvg }),
          })),
          ...(command.category === undefined ? {} : { category: command.category }),
        })),
        categories: manifest.contributes.categories.map((category) => ({
          id: category.id,
          title: category.title,
          ...(category.iconSvg === undefined ? {} : { iconSvg: category.iconSvg }),
        })),
        viewers: manifest.contributes.viewers.map((viewer) => ({
          id: viewer.id,
          title: viewer.title,
          page: viewer.page,
          fileTypes: viewer.fileTypes,
          extensions: viewer.extensions,
          mimeTypes: viewer.mimeTypes,
          mobile: viewer.mobile,
        })),
        ...(manifest.contributes.settings === undefined ? {} : { settings: manifest.contributes.settings }),
        columns: manifest.contributes.columns.map((column) => ({
          id: column.id,
          title: column.title,
          type: column.type as PluginColumnDeclaration["type"],
        })),
        vfsProviders: manifest.contributes.vfsProviders.map((provider) => ({
          id: `${manifest.id}.${provider.id}`,
          label: provider.label,
          extensions: provider.extensions,
        })),
        downloads: manifest.contributes.operations.flatMap((operation) =>
          operation.download === undefined ? [] : [{ operationId: operation.id, ...operation.download }],
        ),
        // A type whose icon was not read (only fakes skip the discovery) is left out.
        fileTypes: manifest.contributes.fileTypes.flatMap((type) =>
          type.iconSvg === undefined
            ? []
            : [
                {
                  id: type.id,
                  title: type.title,
                  extensions: type.extensions,
                  mimeTypes: type.mimeTypes,
                  iconSvg: type.iconSvg,
                  ...(type.badge === undefined ? {} : { badge: type.badge }),
                  content: type.content,
                },
              ],
        ),
        renditions: manifest.contributes.renditions.map((rendition) => ({
          id: rendition.id,
          fileTypes: rendition.fileTypes,
          extensions: rendition.extensions,
        })),
      },
    });
  }
  return entries;
}

function idOf(found: DiscoveredPlugin): string {
  return found.kind === "valid" ? found.manifest.id : found.folderId;
}

function statusFrom(state: PluginStateRecord | undefined): {
  readonly status: PluginStatus;
  readonly reason?: string;
} {
  if (state === undefined || state.enabled) return { status: "enabled" };
  const status = state.disabledBy === "crashes" ? "autoDisabled" : "disabled";
  return state.reason === undefined ? { status } : { status, reason: state.reason };
}
