import { type DomainError, ok, type Result, type UserIdentity } from "@fdash/domain";
import type { PluginView } from "../plugins.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";

/** What the plugin use cases need from the plugin manager. */
export interface PluginAdmin {
  list(): Promise<Result<readonly PluginView[], DomainError>>;
  enable(id: string): Promise<Result<PluginView, DomainError>>;
  disable(id: string): Promise<Result<PluginView, DomainError>>;
}

/** Dependencies of the plugin management use cases. */
export interface PluginUseCaseDeps {
  readonly plugins: PluginAdmin;
  /** Stops a plugin's host process (`PluginHostCoordinator`). */
  readonly pluginHosts: { stop(pluginId: string): Promise<void> };
  readonly access: AccessPolicy;
}

export interface PluginList {
  readonly plugins: readonly PluginView[];
  /** A pending change waits for a restart (brief 8.4). */
  readonly restartRequired: boolean;
}

/** The plugins the user may see, with their status and pending changes (brief 9 `GET /plugins`). */
export class ListPlugins {
  readonly #deps: PluginUseCaseDeps;

  constructor(deps: PluginUseCaseDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity): Promise<Result<PluginList, DomainError>> {
    const listed = await this.#deps.plugins.list();
    if (!listed.ok) return listed;
    const visible: PluginView[] = [];
    for (const plugin of listed.value) {
      const allowed = await this.#deps.access.check(identity, "read", {
        kind: "plugin",
        pluginId: plugin.id,
      });
      if (allowed.ok) visible.push(plugin);
    }
    return ok({ plugins: visible, restartRequired: visible.some((plugin) => plugin.pending !== undefined) });
  }
}

/**
 * Enables a plugin without a restart (brief 8.4): its contributions show again and its host starts
 * on first use. Enabling an enabled plugin changes nothing. A failed plugin is `CONFLICT`.
 */
export class EnablePlugin {
  readonly #deps: PluginUseCaseDeps;

  constructor(deps: PluginUseCaseDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, pluginId: string): Promise<Result<PluginView, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "manage", { kind: "plugin", pluginId });
    if (!allowed.ok) return allowed;
    return this.#deps.plugins.enable(pluginId);
  }
}

/**
 * Disables a plugin without a restart (brief 8.4): stored, announced, and its host stopped. Running
 * plugin tasks are cancelled once tasks exist (M5 L3).
 */
export class DisablePlugin {
  readonly #deps: PluginUseCaseDeps;

  constructor(deps: PluginUseCaseDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, pluginId: string): Promise<Result<PluginView, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "manage", { kind: "plugin", pluginId });
    if (!allowed.ok) return allowed;
    const disabled = await this.#deps.plugins.disable(pluginId);
    if (disabled.ok) await this.#deps.pluginHosts.stop(pluginId);
    return disabled;
  }
}
