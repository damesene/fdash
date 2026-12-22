import { type DomainError, domainError, err, ok, type Result, type UserIdentity } from "@fdash-app/domain";
import { stopPluginWork } from "../plugins/plugin-shutdown.ts";
import type { PluginView } from "../plugins.ts";
import type {
  PluginChangeEffect,
  PluginPackageManager,
  PluginPackageUpload,
  StagedPluginPackage,
} from "../ports/plugin-package-manager.ts";
import type { PluginUseCaseDeps } from "./plugins.ts";

/** A staged change as the owner sees it: the plugin with its pending change, and when it applies. */
export interface PluginChange {
  readonly plugin: PluginView;
  readonly effective: PluginChangeEffect;
}

function packagesOf(deps: PluginUseCaseDeps): Result<PluginPackageManager, DomainError> {
  return deps.packages === undefined
    ? err(domainError("UNSUPPORTED", "Plugins cannot be installed or removed here"))
    : ok(deps.packages);
}

/**
 * Installs or upgrades a plugin, first step (OQ-4, brief 8.4): unpacks and checks the uploaded
 * package and answers what it asks for. Nothing is installed until {@link ConfirmPluginInstall}.
 * Managing plugins is an action on the instance (`manage` on `system`): the plugin id is not known
 * before the package is read.
 */
export class StagePluginInstall {
  readonly #deps: PluginUseCaseDeps;

  constructor(deps: PluginUseCaseDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    upload: PluginPackageUpload,
  ): Promise<Result<StagedPluginPackage, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "manage", { kind: "system" });
    if (!allowed.ok) return allowed;
    const packages = packagesOf(this.#deps);
    return packages.ok ? packages.value.stageInstall(upload) : packages;
  }
}

/**
 * Installs or upgrades a staged package after the owner accepted its permissions (OQ-4). With the
 * v1 adapter it becomes active at the next start; the plugin lists the pending change at once and
 * every client hears `plugins.changed`.
 */
export class ConfirmPluginInstall {
  readonly #deps: PluginUseCaseDeps;

  constructor(deps: PluginUseCaseDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, token: string): Promise<Result<PluginChange, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "manage", { kind: "system" });
    if (!allowed.ok) return allowed;
    const packages = packagesOf(this.#deps);
    if (!packages.ok) return packages;
    const committed = await packages.value.commit(token);
    if (!committed.ok) return committed;
    return changed(this.#deps, packages.value, committed.value.pluginId);
  }
}

/**
 * Removes an installed plugin (brief 8.4): it keeps working until the next start; its settings and
 * stored data are deleted then only when the owner asked for it. Built-in plugins are `CONFLICT`.
 */
export class RemovePlugin {
  readonly #deps: PluginUseCaseDeps;

  constructor(deps: PluginUseCaseDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    pluginId: string,
    options: { readonly deleteData: boolean },
  ): Promise<Result<PluginChange, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "manage", { kind: "plugin", pluginId });
    if (!allowed.ok) return allowed;
    const packages = packagesOf(this.#deps);
    if (!packages.ok) return packages;
    if (packages.value.changeEffect === "now") await stopPluginWork(this.#deps, pluginId);
    const staged = await packages.value.stageRemove(pluginId, options);
    if (!staged.ok) return staged;
    return changed(this.#deps, packages.value, pluginId);
  }
}

/** Discards a plugin's pending install, upgrade or removal (`NOT_FOUND` when it has none). */
export class CancelPluginChange {
  readonly #deps: PluginUseCaseDeps;

  constructor(deps: PluginUseCaseDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, pluginId: string): Promise<Result<void, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "manage", { kind: "plugin", pluginId });
    if (!allowed.ok) return allowed;
    const packages = packagesOf(this.#deps);
    if (!packages.ok) return packages;
    const cancelled = await packages.value.cancelPending(pluginId);
    if (!cancelled.ok) return cancelled;
    await this.#deps.plugins.refreshPending();
    return ok();
  }
}

/** Lists the change on its plugin (and announces it), then answers the plugin as it is now. */
async function changed(
  deps: PluginUseCaseDeps,
  packages: PluginPackageManager,
  pluginId: string,
): Promise<Result<PluginChange, DomainError>> {
  await deps.plugins.refreshPending();
  const plugin = await deps.plugins.get(pluginId);
  return plugin.ok ? ok({ plugin: plugin.value, effective: packages.changeEffect }) : plugin;
}
