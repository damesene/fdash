import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { AppliedPluginChange, Logger, PendingPluginChange } from "@fdash-app/application";
import { PLUGIN_ID_PATTERN } from "@fdash-app/contracts";
import { type DomainError, domainError, ok, type Result } from "@fdash-app/domain";
import { z } from "zod";
import { readJsonFile } from "../../storage/atomic-json-file.ts";
import { renameWithRetry } from "../../system/rename-with-retry.ts";
import { manifestFromJson } from "../manifest-mapping.ts";
import { isDirectory } from "./package-staging.ts";

/** Where the pending area is and what it needs to read it. */
export interface PendingAreaPaths {
  /** `<pluginsDir>/.pending`: one folder per plugin with `package/` or `remove.json`. */
  readonly pendingDir: string;
  readonly pluginsDir: string;
  readonly dataDir: string;
  readonly logger: Logger;
  readonly installedVersion: (pluginId: string) => Promise<string | undefined>;
}

const RemovalSchema = z.object({ deleteData: z.boolean() });

/** Order of applying (brief 8.4): removals, then upgrades, then installs. */
const ORDER = { remove: 0, upgrade: 1, install: 2 } as const;

/**
 * The pending changes, one per plugin folder of the pending area. A folder that cannot be read is
 * left out and logged; it stays until the owner cancels it.
 */
export async function readPendingChanges(
  paths: PendingAreaPaths,
): Promise<Result<readonly PendingPluginChange[], DomainError>> {
  let ids: string[];
  try {
    ids = (await readdir(paths.pendingDir)).filter((name) => PLUGIN_ID_PATTERN.test(name)).sort();
  } catch {
    return ok([]);
  }
  const changes: PendingPluginChange[] = [];
  for (const pluginId of ids) {
    const change = await readChange(paths, pluginId);
    if (change === undefined) {
      paths.logger.warn("A pending plugin change cannot be read", { pluginId });
      continue;
    }
    changes.push(change);
  }
  return ok(changes.sort((a, b) => ORDER[a.change.kind] - ORDER[b.change.kind]));
}

async function readChange(
  paths: PendingAreaPaths,
  pluginId: string,
): Promise<PendingPluginChange | undefined> {
  const folder = join(paths.pendingDir, pluginId);
  const removal = await readJsonFile(join(folder, "remove.json")).catch(() => undefined);
  if (removal?.status === "read") {
    const parsed = RemovalSchema.safeParse(removal.value);
    return parsed.success
      ? { pluginId, change: { kind: "remove" }, deleteData: parsed.data.deleteData }
      : undefined;
  }
  const raw = await readJsonFile(join(folder, "package", "manifest.json")).catch(() => undefined);
  if (raw?.status !== "read") return undefined;
  const manifest = manifestFromJson(raw.value);
  if (!manifest.ok || manifest.value.id !== pluginId) return undefined;
  const installed = await paths.installedVersion(pluginId);
  const { version } = manifest.value;
  return {
    pluginId,
    change: installed === undefined ? { kind: "install", version } : { kind: "upgrade", version },
    manifest: manifest.value,
  };
}

/**
 * Carries out every pending change at startup (brief 8.4), removals first: the plugin's folder is
 * deleted (and its data folder when asked), an upgrade replaces the installed version folder, an
 * install moves the package in. A change that fails is reported, its files are put back as far as
 * possible and it stays pending.
 */
export async function applyPendingChanges(paths: PendingAreaPaths): Promise<readonly AppliedPluginChange[]> {
  await removeFinished(paths);
  const pending = await readPendingChanges(paths);
  const applied: AppliedPluginChange[] = [];
  for (const change of pending.ok ? pending.value : []) {
    try {
      await applyOne(paths, change);
      await rm(join(paths.pendingDir, change.pluginId), { recursive: true, force: true });
      applied.push(change);
    } catch (error) {
      applied.push({ ...change, error: applyError(change, error) });
    }
  }
  return applied;
}

/**
 * Removes pending folders with neither `remove.json` nor `package/`: a change applied by a start
 * that stopped before it removed the folder (the package was moved into place, an upgrade's
 * `previous/` copy may remain). Never shown and never applied, they would stay for good (M5-14).
 */
async function removeFinished(paths: PendingAreaPaths): Promise<void> {
  let ids: string[];
  try {
    ids = (await readdir(paths.pendingDir)).filter((name) => PLUGIN_ID_PATTERN.test(name));
  } catch {
    return;
  }
  for (const pluginId of ids) {
    const folder = join(paths.pendingDir, pluginId);
    const markers = await Promise.all([
      isFile(join(folder, "remove.json")),
      isDirectory(join(folder, "package")),
    ]);
    if (markers.some(Boolean)) continue;
    paths.logger.info("Removing the rest of a pending plugin change that was applied", { pluginId });
    await rm(folder, { recursive: true, force: true });
  }
}

async function applyOne(paths: PendingAreaPaths, change: PendingPluginChange): Promise<void> {
  const installedFolder = join(paths.pluginsDir, change.pluginId);
  const pendingFolder = join(paths.pendingDir, change.pluginId);
  if (change.change.kind === "remove") {
    await rm(installedFolder, { recursive: true, force: true });
    if (change.deleteData === true) {
      await rm(join(paths.dataDir, change.pluginId), { recursive: true, force: true });
    }
    return;
  }
  const versionFolder = join(installedFolder, change.change.version);
  if (change.change.kind === "install") {
    await mkdir(installedFolder, { recursive: true });
    await renameWithRetry(join(pendingFolder, "package"), versionFolder);
    return;
  }
  // An upgrade: the old version folders move aside, so a failure can put them back.
  const previous = join(pendingFolder, "previous");
  await rm(previous, { recursive: true, force: true });
  if (await isDirectory(installedFolder)) await renameWithRetry(installedFolder, previous);
  try {
    await mkdir(installedFolder, { recursive: true });
    await renameWithRetry(join(pendingFolder, "package"), versionFolder);
  } catch (error) {
    await rm(installedFolder, { recursive: true, force: true });
    if (await isDirectory(previous)) await renameWithRetry(previous, installedFolder);
    throw error;
  }
}

function applyError(change: PendingPluginChange, error: unknown): DomainError {
  const verb = { remove: "removed", upgrade: "upgraded", install: "installed" }[change.change.kind];
  return domainError("IO_ERROR", `The plugin could not be ${verb}`, {
    pluginId: change.pluginId,
    reason: error instanceof Error && "code" in error ? String(error.code) : "unknown",
  });
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
