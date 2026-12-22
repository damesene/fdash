import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import type { PluginManifestInfo } from "../plugins/plugin-manifest.ts";
import type {
  AppliedPluginChange,
  PendingPluginChange,
  PluginChangeEffect,
  PluginPackageManager,
  PluginPackageUpload,
  StagedPluginPackage,
} from "../ports/plugin-package-manager.ts";

/**
 * Plugin packages played by the test: `packages` maps an upload's file name to the manifest it
 * holds; `installed` and `builtin` name the plugins already there. Applying pending changes moves
 * them into `installed` (or fails for the ids in `failing`), as the file adapter does on disk.
 */
export class InMemoryPluginPackageManager implements PluginPackageManager {
  readonly changeEffect: PluginChangeEffect = "afterRestart";
  readonly packages = new Map<string, PluginManifestInfo>();
  readonly installed = new Map<string, string>();
  readonly builtin = new Set<string>();
  readonly failing = new Set<string>();
  readonly #staged = new Map<string, PluginManifestInfo>();
  readonly #pending = new Map<string, PendingPluginChange>();
  #tokens = 0;

  async stageInstall(upload: PluginPackageUpload): Promise<Result<StagedPluginPackage, DomainError>> {
    for await (const _chunk of upload.data) {
      // Read the body to the end, as the file adapter does.
    }
    const manifest = this.packages.get(upload.fileName);
    if (manifest === undefined) return err(domainError("VALIDATION_ERROR", "manifest.json is missing"));
    if (this.builtin.has(manifest.id)) {
      return err(domainError("CONFLICT", `'${manifest.id}' is a built-in plugin`, { pluginId: manifest.id }));
    }
    const current = this.installed.get(manifest.id);
    if (current === manifest.version) {
      return err(domainError("CONFLICT", "This version is installed already", { pluginId: manifest.id }));
    }
    this.#tokens += 1;
    const token = `staged-token-${String(this.#tokens).padStart(4, "0")}`;
    this.#staged.set(token, manifest);
    return ok({
      token,
      pluginId: manifest.id,
      name: manifest.name,
      version: manifest.version,
      permissions: manifest.permissions,
      ...(current === undefined ? {} : { upgradeFrom: current }),
      expiresAt: 15 * 60_000,
    });
  }

  async commit(token: string): Promise<Result<PendingPluginChange, DomainError>> {
    const manifest = this.#staged.get(token);
    if (manifest === undefined) return err(domainError("NOT_FOUND", "No staged package with this token"));
    this.#staged.delete(token);
    const change: PendingPluginChange = {
      pluginId: manifest.id,
      change: {
        kind: this.installed.has(manifest.id) ? "upgrade" : "install",
        version: manifest.version,
      },
      manifest,
    };
    this.#pending.set(manifest.id, change);
    return ok(change);
  }

  async stageRemove(
    pluginId: string,
    options: { readonly deleteData: boolean },
  ): Promise<Result<PendingPluginChange, DomainError>> {
    if (this.builtin.has(pluginId)) {
      return err(domainError("CONFLICT", "Built-in plugins cannot be removed", { pluginId }));
    }
    if (!this.installed.has(pluginId)) return err(domainError("NOT_FOUND", `No plugin '${pluginId}'`));
    const change: PendingPluginChange = {
      pluginId,
      change: { kind: "remove" },
      deleteData: options.deleteData,
    };
    this.#pending.set(pluginId, change);
    return ok(change);
  }

  async cancelPending(pluginId: string): Promise<Result<void, DomainError>> {
    return this.#pending.delete(pluginId)
      ? ok()
      : err(domainError("NOT_FOUND", `No pending change of '${pluginId}'`, { pluginId }));
  }

  async listPending(): Promise<Result<readonly PendingPluginChange[], DomainError>> {
    return ok([...this.#pending.values()]);
  }

  async applyPending(): Promise<readonly AppliedPluginChange[]> {
    this.#staged.clear();
    const order = { remove: 0, upgrade: 1, install: 2 } as const;
    const changes = [...this.#pending.values()].sort((a, b) => order[a.change.kind] - order[b.change.kind]);
    return changes.map((change) => {
      if (this.failing.has(change.pluginId)) {
        return { ...change, error: domainError("IO_ERROR", "The package could not be moved") };
      }
      this.#pending.delete(change.pluginId);
      if (change.change.kind === "remove") this.installed.delete(change.pluginId);
      else this.installed.set(change.pluginId, change.change.version);
      return change;
    });
  }
}
