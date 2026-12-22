import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { DiscoveredPlugin, Logger, PluginDiscovery, PluginManifestInfo } from "@fdash-app/application";
import { categoryWarningText, resolveCommandCategories } from "@fdash-app/contracts";
import { compareVersions, domainError, type PluginSource, parseVersion } from "@fdash-app/domain";
import { readJsonFile } from "../storage/atomic-json-file.ts";
import { manifestFromJson, unknownWhenKeys } from "./manifest-mapping.ts";
import { MAX_SVG_ICON_BYTES, sanitizeSvgIcon } from "./svg-icon.ts";

export interface FsPluginDiscoveryOptions {
  /** Built-in plugins, `<builtinDir>/<id>/manifest.json` (brief 8.3). */
  readonly builtinDir: string;
  /** Installed plugins, `<installedDir>/<id>/<version>/manifest.json`. */
  readonly installedDir: string;
  readonly logger: Logger;
}

/**
 * Finds plugin packages in the built-in and installed plugin folders and reads their manifests
 * (brief 8.3). Folders starting with `.` (the `.pending` staging area) and files are skipped.
 * Nothing of a plugin is executed.
 */
export class FsPluginDiscovery implements PluginDiscovery {
  readonly #options: FsPluginDiscoveryOptions;

  constructor(options: FsPluginDiscoveryOptions) {
    this.#options = options;
  }

  async discover(): Promise<readonly DiscoveredPlugin[]> {
    const found: DiscoveredPlugin[] = [];
    for (const id of await this.#folders(this.#options.builtinDir)) {
      found.push(
        this.#warn(await readPluginPackage("builtin", join(this.#options.builtinDir, id), id, undefined)),
      );
    }
    for (const id of await this.#folders(this.#options.installedDir)) {
      const versions = (await this.#folders(join(this.#options.installedDir, id))).sort(newestFirst);
      const [newest, ...ignored] = versions;
      if (newest === undefined) continue;
      if (ignored.length > 0) {
        this.#options.logger.warn("Plugin has several version folders; using the newest", {
          pluginId: id,
          used: newest,
          ignored,
        });
      }
      found.push(
        this.#warn(
          await readPluginPackage("installed", join(this.#options.installedDir, id, newest), id, newest),
        ),
      );
    }
    this.#warnCategories(found);
    return found;
  }

  /**
   * Logs what the command categories of the found plugins clash on or leave undeclared (owner
   * decision 2026-12-21): the same rule the web client resolves them with, never a failure.
   */
  #warnCategories(found: readonly DiscoveredPlugin[]): void {
    const sources = found.flatMap((plugin) =>
      plugin.kind === "valid"
        ? [
            {
              pluginId: plugin.manifest.id,
              declared: plugin.manifest.contributes.categories,
              used: plugin.manifest.contributes.commands.flatMap((command) =>
                command.category === undefined ? [] : [command.category],
              ),
            },
          ]
        : [],
    );
    for (const warning of resolveCommandCategories(sources).warnings) {
      this.#options.logger.warn(categoryWarningText(warning), {
        category: warning.categoryId,
        ...(warning.kind === "clash"
          ? { pluginId: warning.pluginId, winner: warning.winner }
          : { pluginIds: warning.pluginIds }),
      });
    }
  }

  /** Logs, once per plugin, the when-clause keys this fdash does not know (ADR-0025). */
  #warn(plugin: DiscoveredPlugin): DiscoveredPlugin {
    if (plugin.kind === "valid") {
      const keys = unknownWhenKeys(plugin.manifest);
      if (keys.length > 0) {
        this.#options.logger.warn("Plugin when clauses read unknown context keys; they count as unset", {
          pluginId: plugin.manifest.id,
          keys,
        });
      }
    }
    return plugin;
  }

  /** Sub-folders of `dir` by name, without hidden ones; none when `dir` is missing or unreadable. */
  async #folders(dir: string): Promise<string[]> {
    try {
      const entries = await readdir(dir, { withFileTypes: true });
      return entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map((entry) => entry.name)
        .sort();
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      if (code !== "ENOENT")
        this.#options.logger.error("Cannot read a plugins folder", { reason: String(code) });
      return [];
    }
  }
}

/** Reads and checks one package folder as discovery does (also used for staged packages). */
export async function readPluginPackage(
  source: PluginSource,
  location: string,
  folderId: string,
  version: string | undefined,
): Promise<DiscoveredPlugin> {
  const invalid = (message: string, details?: Record<string, unknown>): DiscoveredPlugin => ({
    kind: "invalid",
    source,
    location,
    folderId,
    ...(version === undefined ? {} : { version }),
    problem: domainError("VALIDATION_ERROR", message, details),
  });
  let read: Awaited<ReturnType<typeof readJsonFile>>;
  try {
    read = await readJsonFile(join(location, "manifest.json"));
  } catch {
    return invalid("manifest.json cannot be read");
  }
  if (read.status === "missing") return invalid("manifest.json is missing");
  if (read.status === "invalid") return invalid("manifest.json is not valid JSON");
  const manifest = manifestFromJson(read.value);
  if (!manifest.ok) return invalid(manifest.error.message, manifest.error.details);
  if (manifest.value.id !== folderId) {
    return invalid(`The manifest id '${manifest.value.id}' differs from its folder '${folderId}'`);
  }
  if (version !== undefined && manifest.value.version !== version) {
    return invalid(`The manifest version '${manifest.value.version}' differs from its folder '${version}'`);
  }
  const server = manifest.value.entry.server;
  if (server !== undefined && !(await isFile(join(location, ...server.split("/"))))) {
    return invalid(`The server entry '${server}' is missing`);
  }
  for (const { page, id } of [
    ...manifest.value.contributes.viewers,
    ...manifest.value.contributes.sidePanels,
  ]) {
    if (!(await isFile(join(location, ...page.split("/"))))) {
      return invalid(`The page '${page}' of '${id}' is missing`);
    }
  }
  const icons = await withIcons(location, manifest.value);
  if (typeof icons === "string") return invalid(icons);
  return { kind: "valid", source, location, manifest: icons };
}

/**
 * The manifest with its command, category and file type icons read and sanitised (ADR-0026,
 * OQ-7); a missing or unsafe icon is the plugin's problem, named with its owner and the file.
 */
async function withIcons(
  location: string,
  manifest: PluginManifestInfo,
): Promise<PluginManifestInfo | string> {
  const svgs = new Map<string, string>();
  const owners = [
    ...manifest.contributes.commands.map((command) => ({
      what: `command '${command.id}'`,
      files: [command.icon, ...command.variants.map((variant) => variant.icon)],
    })),
    ...manifest.contributes.categories.map((category) => ({
      what: `category '${category.id}'`,
      files: [category.icon],
    })),
    ...manifest.contributes.fileTypes.map((type) => ({
      what: `file type '${type.id}'`,
      files: [type.icon],
    })),
  ];
  for (const { what, files } of owners) {
    for (const file of files) {
      if (file === undefined || svgs.has(file)) continue;
      const read = await readIcon(join(location, ...file.split("/")));
      if (!read.ok) return `The icon '${file}' of ${what} ${read.reason}`;
      svgs.set(file, read.svg);
    }
  }
  const svgOf = (file: string | undefined) => {
    const svg = file === undefined ? undefined : svgs.get(file);
    return svg === undefined ? {} : { iconSvg: svg };
  };
  const commands = manifest.contributes.commands.map((command) => ({
    ...command,
    ...svgOf(command.icon),
    variants: command.variants.map((variant) => ({ ...variant, ...svgOf(variant.icon) })),
  }));
  const categories = manifest.contributes.categories.map((category) => ({
    ...category,
    ...svgOf(category.icon),
  }));
  const fileTypes = manifest.contributes.fileTypes.map((type) => ({ ...type, ...svgOf(type.icon) }));
  return { ...manifest, contributes: { ...manifest.contributes, commands, categories, fileTypes } };
}

async function readIcon(path: string): Promise<ReturnType<typeof sanitizeSvgIcon>> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return { ok: false, reason: "is missing" };
    if (info.size > MAX_SVG_ICON_BYTES)
      return { ok: false, reason: `is larger than ${MAX_SVG_ICON_BYTES} bytes` };
    return sanitizeSvgIcon(await readFile(path));
  } catch {
    return { ok: false, reason: "is missing" };
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** Newest semantic version first; names that are not versions last, by name. */
function newestFirst(a: string, b: string): number {
  const [left, right] = [parseVersion(a), parseVersion(b)];
  if (left !== undefined && right !== undefined) return compareVersions(right, left);
  if (left !== undefined) return -1;
  if (right !== undefined) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}
