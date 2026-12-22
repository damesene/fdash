import { type DomainError, ok, type Result, type UserIdentity, type VfsPath } from "@fdash-app/domain";
import type {
  PluginOperationDeclaration,
  PluginPages,
  PluginView,
  VfsProviderDeclaration,
} from "../plugins.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { JobScheduler } from "../ports/job-scheduler.ts";
import type { PluginPackageManager } from "../ports/plugin-package-manager.ts";

/** What the plugin use cases need from the plugin manager. */
export interface PluginAdmin {
  list(): Promise<Result<readonly PluginView[], DomainError>>;
  get(id: string): Promise<Result<PluginView, DomainError>>;
  enable(id: string): Promise<Result<PluginView, DomainError>>;
  disable(id: string): Promise<Result<PluginView, DomainError>>;
  vfsProviders(): Promise<Result<readonly VfsProviderDeclaration[], DomainError>>;
  operations(): Promise<Result<readonly PluginOperationDeclaration[], DomainError>>;
  /** Where an enabled plugin's pages are served from (brief 8.7). */
  pages(id: string): Promise<Result<PluginPages, DomainError>>;
  /** Reads the staged package changes again and announces the list (brief 8.4). */
  refreshPending(): Promise<void>;
}

/** Dependencies of the plugin management use cases. */
export interface PluginUseCaseDeps {
  readonly plugins: PluginAdmin;
  /** Stops a plugin's host process (`PluginHostCoordinator`). */
  readonly pluginHosts: { stop(pluginId: string): Promise<void> };
  readonly access: AccessPolicy;
  readonly jobs: JobRepository;
  readonly scheduler: JobScheduler;
  /** Open mounts; a disabled plugin's mounts close (`RootResolver`). */
  readonly resolver?: { closeMountsOf(pluginId: string): Promise<readonly VfsPath[]> };
  readonly events?: EventPublisher;
  /** Installs, upgrades and removes packages (brief 8.4); without it those use cases are `UNSUPPORTED`. */
  readonly packages?: PluginPackageManager;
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
 * Disables a plugin without a restart (brief 8.4): stored, announced, its queued and running tasks
 * cancelled, its mounts closed (tabs showing them leave, `mounts.closed`) and its host stopped.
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
    if (!disabled.ok) return disabled;
    const active = await this.#deps.jobs.list({
      owner: "all",
      statuses: ["queued", "running", "waitingInput"],
    });
    for (const job of active.ok ? active.value : []) {
      if (job.kind === "pluginTask" && job.task?.pluginId === pluginId)
        await this.#deps.scheduler.cancel(job.id);
    }
    const closed = (await this.#deps.resolver?.closeMountsOf(pluginId)) ?? [];
    if (closed.length > 0) {
      this.#deps.events?.publish({ type: "mounts.closed", roots: closed, reason: "pluginUnavailable" });
    }
    await this.#deps.pluginHosts.stop(pluginId);
    return disabled;
  }
}
