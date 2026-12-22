import {
  autoDisablePlugin,
  type DomainError,
  disablePlugin,
  domainError,
  enablePlugin,
  err,
  failPlugin,
  ok,
  type Plugin,
  type ProviderId,
  type Result,
} from "@fdash/domain";
import type {
  PluginOperationDeclaration,
  PluginPages,
  PluginView,
  VfsProviderDeclaration,
} from "../plugins.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { Logger } from "../ports/logger.ts";
import type { PluginDiscovery } from "../ports/plugin-discovery.ts";
import type { PluginHostSpec } from "../ports/plugin-host-pool.ts";
import type { PluginRegistry } from "../ports/plugin-registry.ts";
import type { PluginStateRecord, PluginStateRepository } from "../ports/plugin-state-repository.ts";
import type { PluginHostOffer } from "./check-manifest.ts";
import { buildCatalog, type CatalogEntry } from "./plugin-catalog.ts";

export interface PluginManagerDeps {
  readonly discovery: PluginDiscovery;
  readonly state: PluginStateRepository;
  readonly events: EventPublisher;
  readonly logger: Logger;
  readonly offer: PluginHostOffer;
}

/**
 * The plugins of this fdash (brief 8.3, 8.4): found once at startup (`load`), each with a status
 * the owner changes without a restart (`enable`, `disable`) and the core changes after crashes
 * (`autoDisable`) or a failed handshake (`fail`). Owner choices and automatic disabling are stored
 * through `PluginStateRepository`; every change is announced as `plugins.changed`. Changes run one
 * after another. Starting and stopping hosts is the `PluginHostCoordinator`'s job.
 */
export class PluginManager implements PluginRegistry {
  readonly #deps: PluginManagerDeps;
  #entries: readonly CatalogEntry[] = [];
  #records: readonly PluginStateRecord[] = [];
  #revision = 0;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(deps: PluginManagerDeps) {
    this.#deps = deps;
  }

  /**
   * Discovers the packages and reads the stored state. Called once at startup, before routes
   * serve. Fails only when the state file is unreadable (brief 10.2: startup stops).
   */
  async load(): Promise<Result<void, DomainError>> {
    const stored = await this.#deps.state.load();
    if (!stored.ok) return stored;
    const discovered = await this.#deps.discovery.discover();
    this.#records = stored.value.value;
    this.#revision = stored.value.revision;
    this.#entries = buildCatalog(discovered, this.#records, this.#deps.offer);
    for (const { view } of this.#entries) {
      if (view.status === "failed") {
        this.#deps.logger.warn("Plugin cannot run", { pluginId: view.id, reason: view.reason });
      }
    }
    return ok(undefined);
  }

  async list(): Promise<Result<readonly PluginView[], DomainError>> {
    return ok(this.#entries.map((entry) => entry.view));
  }

  async get(id: string): Promise<Result<PluginView, DomainError>> {
    const entry = this.#entry(id);
    return entry.ok ? ok(entry.value.view) : entry;
  }

  async vfsProviders(): Promise<Result<readonly VfsProviderDeclaration[], DomainError>> {
    return ok(
      this.#enabled().flatMap(({ view, manifest }) =>
        (manifest?.contributes.vfsProviders ?? []).map((provider) => ({
          providerId: `${view.id}.${provider.id}` as ProviderId,
          pluginId: view.id,
          label: provider.label,
          extensions: provider.extensions,
          signatures: provider.signatures,
        })),
      ),
    );
  }

  async operations(): Promise<Result<readonly PluginOperationDeclaration[], DomainError>> {
    return ok(
      this.#enabled().flatMap(({ view, manifest }) =>
        (manifest?.contributes.operations ?? []).map((operation) => ({
          pluginId: view.id,
          operationId: operation.id,
          title: operation.title,
          output: operation.output,
          inputSchema: operation.form ?? { type: "object", properties: {} },
        })),
      ),
    );
  }

  /**
   * What a host needs to run an enabled plugin's server code. `NOT_FOUND` for an unknown plugin,
   * `PLUGIN_ERROR` (`details.status`) for one that is not enabled, `UNSUPPORTED` without server code.
   */
  hostSpec(id: string): Result<PluginHostSpec, DomainError> {
    const found = this.#entry(id);
    if (!found.ok) return found;
    const { view, manifest, location } = found.value;
    if (view.status !== "enabled" || manifest === undefined) {
      return err(
        domainError("PLUGIN_ERROR", `Plugin '${id}' is not enabled`, { pluginId: id, status: view.status }),
      );
    }
    if (manifest.entry.server === undefined) {
      return err(domainError("UNSUPPORTED", `Plugin '${id}' has no server code`, { pluginId: id }));
    }
    return ok({
      pluginId: id,
      version: view.version,
      location,
      serverEntry: manifest.entry.server,
      runtime: manifest.entry.runtime,
      network: manifest.permissions.network.length > 0,
    });
  }

  /**
   * Where an enabled plugin's pages are served from (brief 8.7): the folder of each page and
   * `assets`. `NOT_FOUND` for an unknown plugin, one that is not enabled, or one without pages.
   */
  async pages(id: string): Promise<Result<PluginPages, DomainError>> {
    const found = this.#entry(id);
    if (!found.ok) return found;
    const { view, manifest, location } = found.value;
    const pages = [...(manifest?.contributes.viewers ?? []), ...(manifest?.contributes.sidePanels ?? [])];
    if (view.status !== "enabled" || manifest === undefined || pages.length === 0) {
      return err(domainError("NOT_FOUND", `Plugin '${id}' has no pages to show`, { pluginId: id }));
    }
    const folders = new Map<string, readonly string[]>([["assets", ["assets"]]]);
    for (const { page } of pages) {
      const folder = page.split("/").slice(0, -1);
      folders.set(folder.join("/"), folder);
    }
    return ok({
      pluginId: id,
      version: view.version,
      location,
      folders: [...folders.values()],
      readsFiles: manifest.permissions.fs === "read",
    });
  }

  /** Enables a plugin; stored and announced. A failed plugin is refused with `CONFLICT`. */
  enable(id: string): Promise<Result<PluginView, DomainError>> {
    return this.#change(id, (plugin) => enablePlugin(plugin), { enabled: true, crashCount: 0 });
  }

  /** Disables a plugin on the owner's request; stored and announced. */
  disable(id: string): Promise<Result<PluginView, DomainError>> {
    return this.#change(id, (plugin) => ok(disablePlugin(plugin)), {
      enabled: false,
      disabledBy: "owner",
      crashCount: 0,
    });
  }

  /** Disables a plugin after repeated crashes (brief 8.10); stored and announced. */
  autoDisable(id: string, reason: string, crashCount: number): Promise<Result<PluginView, DomainError>> {
    return this.#change(id, (plugin) => ok(autoDisablePlugin(plugin, reason)), {
      enabled: false,
      disabledBy: "crashes",
      reason,
      crashCount,
    });
  }

  /**
   * Marks a plugin as unable to run on this fdash (for example a capability its code requires in
   * the handshake is missing). Not stored: the next start checks the package again.
   */
  fail(id: string, reason: string): Promise<Result<PluginView, DomainError>> {
    return this.#change(id, (plugin) => ok(failPlugin(plugin, reason)), undefined);
  }

  #change(
    id: string,
    transition: (plugin: Plugin) => Result<Plugin, DomainError>,
    record: Omit<PluginStateRecord, "id"> | undefined,
  ): Promise<Result<PluginView, DomainError>> {
    const run = async (): Promise<Result<PluginView, DomainError>> => {
      const found = this.#entry(id);
      if (!found.ok) return found;
      const next = transition(found.value.view);
      if (!next.ok) return next;
      const view: PluginView = { ...withoutStatus(found.value.view), ...next.value };
      if (sameStatus(view, found.value.view)) return ok(view);
      if (record !== undefined) {
        const stored = await this.#store({ id, ...record, ...installedVersion(view) });
        if (!stored.ok) return stored;
      }
      this.#entries = this.#entries.map((entry) => (entry.view.id === id ? { ...entry, view } : entry));
      this.#deps.events.publish({ type: "plugins.changed" });
      this.#deps.logger.info("Plugin status changed", { pluginId: id, status: view.status });
      return ok(view);
    };
    const result = this.#queue.then(run, run);
    this.#queue = result;
    return result;
  }

  async #store(record: PluginStateRecord): Promise<Result<void, DomainError>> {
    const records = [...this.#records.filter((existing) => existing.id !== record.id), record].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
    const saved = await this.#deps.state.replace(records, this.#revision);
    if (!saved.ok) return saved;
    this.#records = saved.value.value;
    this.#revision = saved.value.revision;
    return ok(undefined);
  }

  #entry(id: string): Result<CatalogEntry, DomainError> {
    const entry = this.#entries.find((candidate) => candidate.view.id === id);
    return entry === undefined
      ? err(domainError("NOT_FOUND", `No plugin '${id}'`, { pluginId: id }))
      : ok(entry);
  }

  #enabled(): readonly CatalogEntry[] {
    return this.#entries.filter((entry) => entry.view.status === "enabled");
  }
}

function withoutStatus(view: PluginView): Omit<PluginView, "status" | "reason"> {
  const { status: _status, reason: _reason, ...rest } = view;
  return rest;
}

function sameStatus(a: PluginView, b: PluginView): boolean {
  return a.status === b.status && a.reason === b.reason;
}

function installedVersion(view: PluginView): { readonly installedVersion?: string } {
  return view.source === "installed" ? { installedVersion: view.version } : {};
}
