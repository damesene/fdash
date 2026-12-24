import { randomBytes } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  AppliedPluginChange,
  Clock,
  Logger,
  PendingPluginChange,
  PluginChangeEffect,
  PluginHostOffer,
  PluginPackageManager,
  PluginPackageUpload,
  StagedPluginPackage,
} from "@fdash-app/application";
import { PLUGIN_ID_PATTERN } from "@fdash-app/contracts";
import {
  compareVersions,
  type DomainError,
  domainError,
  err,
  ok,
  parseVersion,
  type Result,
} from "@fdash-app/domain";
import { z } from "zod";
import { readJsonFile, writeJsonFileAtomic } from "../../storage/atomic-json-file.ts";
import { renameWithRetry } from "../../system/rename-with-retry.ts";
import {
  isDirectory,
  isFile,
  PLUGIN_PACKAGE_LIMITS,
  type PluginPackageLimits,
  receivePackage,
  unpackPackage,
} from "./package-staging.ts";
import { applyPendingChanges, readPendingChanges } from "./pending-area.ts";

export interface FsPluginPackageManagerOptions {
  /** Installed plugins, `<pluginsDir>/<id>/<version>/`, with `.pending/` and `.staging/` (brief 8.3). */
  readonly pluginsDir: string;
  /** Built-in plugins; their ids cannot be installed or removed. */
  readonly builtinDir: string;
  /** Plugin settings and data folders, `<dataDir>/<id>/`. */
  readonly dataDir: string;
  readonly offer: PluginHostOffer;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly limits?: PluginPackageLimits;
  /** Moves a confirmed package to the pending area; `renameWithRetry` by default (tests replace it). */
  readonly rename?: (from: string, to: string) => Promise<void>;
}

/** What `.staging/<token>/staged.json` remembers until the owner confirms. */
const StagedRecordSchema = z.object({
  pluginId: z.string().regex(PLUGIN_ID_PATTERN),
  version: z.string().min(1),
  root: z.array(z.string().min(1)),
  expiresAt: z.int().nonnegative(),
});

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * Plugin packages on disk (brief 8.4, ADR-0012). An upload is unpacked into
 * `.staging/<token>/` and checked; confirming moves it to `.pending/<id>/package/`, a removal
 * writes `.pending/<id>/remove.json`, and `applyPending` carries them out at the next start.
 * Every change stays below `pluginsDir` and the plugin's data folder; all renames stay on one
 * filesystem. Only the server process calls it (principle 5).
 */
export class FsPluginPackageManager implements PluginPackageManager {
  readonly changeEffect: PluginChangeEffect = "afterRestart";
  readonly #options: FsPluginPackageManagerOptions;
  readonly #limits: PluginPackageLimits;
  /** The last operation at the staged and the pending packages ({@link #alone}). */
  #last: Promise<unknown> = Promise.resolve();

  constructor(options: FsPluginPackageManagerOptions) {
    this.#options = options;
    this.#limits = options.limits ?? PLUGIN_PACKAGE_LIMITS;
  }

  /**
   * Runs one operation after the other: of two confirmations of one package at once, the second
   * would remove what the first has just moved.
   */
  #alone<T>(run: () => Promise<T>): Promise<T> {
    const result = this.#last.then(run, run);
    this.#last = result;
    return result;
  }

  get #stagingDir(): string {
    return join(this.#options.pluginsDir, ".staging");
  }

  get #pendingDir(): string {
    return join(this.#options.pluginsDir, ".pending");
  }

  async stageInstall(upload: PluginPackageUpload): Promise<Result<StagedPluginPackage, DomainError>> {
    await this.#alone(() => this.#sweepExpired());
    const token = randomBytes(24).toString("base64url");
    const folder = join(this.#stagingDir, token);
    try {
      await mkdir(folder, { recursive: true });
      const staged = await this.#stage(upload, folder, token);
      if (!staged.ok) await rm(folder, { recursive: true, force: true });
      return staged;
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      return err(ioError("The package could not be stored", error));
    }
  }

  async #stage(
    upload: PluginPackageUpload,
    folder: string,
    token: string,
  ): Promise<Result<StagedPluginPackage, DomainError>> {
    const archive = join(folder, "upload.zip");
    const received = await receivePackage(upload, archive, this.#limits.maxPackageBytes);
    if (!received.ok) return received;
    const unpacked = await unpackPackage(
      archive,
      join(folder, "unpacked"),
      this.#limits,
      this.#options.offer,
    );
    if (!unpacked.ok) return unpacked;
    await rm(archive);
    const { manifest, root } = unpacked.value;
    if (await isDirectory(join(this.#options.builtinDir, manifest.id))) {
      return err(domainError("CONFLICT", `'${manifest.id}' is a built-in plugin`, { pluginId: manifest.id }));
    }
    const installed = await this.#installedVersion(manifest.id);
    if (installed === manifest.version) {
      return err(
        domainError("CONFLICT", `Version ${manifest.version} of '${manifest.id}' is installed already`, {
          pluginId: manifest.id,
        }),
      );
    }
    const expiresAt = this.#options.clock.now() + this.#limits.stagedTtlMs;
    const relative = root.slice(folder.length + 1).split(/[\\/]/);
    await writeJsonFileAtomic(
      join(folder, "staged.json"),
      { pluginId: manifest.id, version: manifest.version, root: relative, expiresAt },
      ".tmp",
    );
    this.#options.logger.info("Plugin package staged", { pluginId: manifest.id, version: manifest.version });
    return ok({
      token,
      pluginId: manifest.id,
      name: manifest.name,
      ...(manifest.description === undefined ? {} : { description: manifest.description }),
      version: manifest.version,
      permissions: manifest.permissions,
      ...(installed === undefined ? {} : { upgradeFrom: installed }),
      expiresAt,
    });
  }

  commit(token: string): Promise<Result<PendingPluginChange, DomainError>> {
    return this.#alone(() => this.#commit(token));
  }

  async #commit(token: string): Promise<Result<PendingPluginChange, DomainError>> {
    const missing = err(domainError("NOT_FOUND", "No staged plugin package with this token"));
    if (!TOKEN_PATTERN.test(token)) return missing;
    const folder = join(this.#stagingDir, token);
    const read = await readJsonFile(join(folder, "staged.json")).catch(() => undefined);
    const record = read?.status === "read" ? StagedRecordSchema.safeParse(read.value) : undefined;
    if (record === undefined || !record.success || record.data.expiresAt < this.#options.clock.now()) {
      return missing;
    }
    const { pluginId, version } = record.data;
    try {
      const target = join(this.#pendingDir, pluginId);
      await rm(target, { recursive: true, force: true });
      await mkdir(target, { recursive: true });
      const rename = this.#options.rename ?? renameWithRetry;
      await rename(join(folder, ...record.data.root), join(target, "package"));
      await rm(folder, { recursive: true, force: true });
    } catch (error) {
      return err(ioError("The package could not be staged", error));
    }
    const kind = (await this.#installedVersion(pluginId)) === undefined ? "install" : "upgrade";
    this.#options.logger.info("Plugin change staged", { pluginId, change: kind, version });
    const pending = await readPendingChanges(this.#paths());
    const change = pending.ok ? pending.value.find((found) => found.pluginId === pluginId) : undefined;
    return change === undefined ? ok({ pluginId, change: { kind, version } }) : ok(change);
  }

  stageRemove(
    pluginId: string,
    options: { readonly deleteData: boolean },
  ): Promise<Result<PendingPluginChange, DomainError>> {
    return this.#alone(() => this.#stageRemove(pluginId, options));
  }

  async #stageRemove(
    pluginId: string,
    options: { readonly deleteData: boolean },
  ): Promise<Result<PendingPluginChange, DomainError>> {
    // The id names folders below; only a valid id is ever joined into a path (M5-23).
    if (!PLUGIN_ID_PATTERN.test(pluginId)) {
      return err(domainError("NOT_FOUND", `No installed plugin '${pluginId}'`, { pluginId }));
    }
    if (await isDirectory(join(this.#options.builtinDir, pluginId))) {
      return err(domainError("CONFLICT", "Built-in plugins cannot be removed; disable them", { pluginId }));
    }
    if ((await this.#installedVersion(pluginId)) === undefined) {
      return err(domainError("NOT_FOUND", `No installed plugin '${pluginId}'`, { pluginId }));
    }
    try {
      const target = join(this.#pendingDir, pluginId);
      await rm(target, { recursive: true, force: true });
      await mkdir(target, { recursive: true });
      await writeJsonFileAtomic(join(target, "remove.json"), { deleteData: options.deleteData }, ".tmp");
    } catch (error) {
      return err(ioError("The removal could not be staged", error));
    }
    this.#options.logger.info("Plugin change staged", { pluginId, change: "remove" });
    return ok({ pluginId, change: { kind: "remove" }, deleteData: options.deleteData });
  }

  cancelPending(pluginId: string): Promise<Result<void, DomainError>> {
    return this.#alone(() => this.#cancelPending(pluginId));
  }

  async #cancelPending(pluginId: string): Promise<Result<void, DomainError>> {
    const target = join(this.#pendingDir, pluginId);
    if (!PLUGIN_ID_PATTERN.test(pluginId) || !(await isDirectory(target))) {
      return err(domainError("NOT_FOUND", `No pending change of '${pluginId}'`, { pluginId }));
    }
    await rm(target, { recursive: true, force: true });
    this.#options.logger.info("Pending plugin change cancelled", { pluginId });
    return ok();
  }

  listPending(): Promise<Result<readonly PendingPluginChange[], DomainError>> {
    return this.#alone(() => readPendingChanges(this.#paths()));
  }

  applyPending(): Promise<readonly AppliedPluginChange[]> {
    return this.#alone(async () => {
      await rm(this.#stagingDir, { recursive: true, force: true });
      return applyPendingChanges(this.#paths());
    });
  }

  #paths() {
    return {
      pendingDir: this.#pendingDir,
      pluginsDir: this.#options.pluginsDir,
      dataDir: this.#options.dataDir,
      logger: this.#options.logger,
      installedVersion: (id: string) => this.#installedVersion(id),
    };
  }

  /** The newest installed version folder of a plugin, as discovery picks it. */
  async #installedVersion(pluginId: string): Promise<string | undefined> {
    let names: string[];
    try {
      names = (await readdir(join(this.#options.pluginsDir, pluginId), { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map((entry) => entry.name);
    } catch {
      return undefined;
    }
    const versions = names.flatMap((name) => {
      const version = parseVersion(name);
      return version === undefined ? [] : [{ name, version }];
    });
    versions.sort((a, b) => compareVersions(b.version, a.version));
    return versions[0]?.name ?? names.sort()[0];
  }

  /** Staged packages nobody confirmed in time are discarded. */
  async #sweepExpired(): Promise<void> {
    let tokens: string[];
    try {
      tokens = await readdir(this.#stagingDir);
    } catch {
      return;
    }
    const now = this.#options.clock.now();
    for (const token of tokens) {
      const folder = join(this.#stagingDir, token);
      const read = (await isFile(join(folder, "staged.json")))
        ? await readJsonFile(join(folder, "staged.json")).catch(() => undefined)
        : undefined;
      const record = read?.status === "read" ? StagedRecordSchema.safeParse(read.value) : undefined;
      // A folder without a record is an upload in progress (or one that failed); it is removed
      // at the next start by `applyPending`.
      if (record?.success === true && record.data.expiresAt < now) {
        await rm(folder, { recursive: true, force: true });
      }
    }
  }
}

function ioError(message: string, error: unknown): DomainError {
  return domainError("IO_ERROR", message, {
    reason: error instanceof Error && "code" in error ? String(error.code) : "unknown",
  });
}
