import { type DomainError, domainError, err, ok, type PluginId, type Result } from "@fdash-app/domain";
import type { PluginManifestInfo } from "../plugins/plugin-manifest.ts";
import type { DiscoveredPlugin, PluginDiscovery } from "../ports/plugin-discovery.ts";
import type {
  PluginGuestCall,
  PluginGuestResults,
  PluginHelloAnswer,
  PluginHostCall,
  PluginHostEvent,
  PluginHostPool,
  PluginHostSpec,
} from "../ports/plugin-host-pool.ts";
import type { PluginKvScope, PluginKvStore } from "../ports/plugin-kv-store.ts";
import type {
  PluginSettingsChange,
  PluginSettingsRepository,
  PluginSettingsValues,
} from "../ports/plugin-settings-repository.ts";
import type { PluginStateRecord, PluginStateRepository } from "../ports/plugin-state-repository.ts";
import type { Revisioned } from "../settings.ts";

/** A valid manifest with nothing contributed, for tests; `overrides` replace top-level fields. */
export function testPluginManifest(
  id: string,
  overrides: Partial<PluginManifestInfo> = {},
): PluginManifestInfo {
  return {
    id: id as PluginId,
    name: id,
    version: "1.0.0",
    sdk: "^0.1.0",
    entry: { server: "server.js", runtime: "js" },
    capabilities: { requires: [], uses: [] },
    activation: [],
    permissions: { fs: "none", network: [] },
    contributes: {
      commands: [],
      categories: [],
      columns: [],
      forms: [],
      reports: [],
      fileTypes: [],
      vfsProviders: [],
      operations: [],
      viewers: [],
      sidePanels: [],
      renditions: [],
    },
    ...overrides,
  };
}

/** A valid built-in package of `manifest` at `/plugins/<id>`. */
export function discovered(
  manifest: PluginManifestInfo,
  source: "builtin" | "installed" = "builtin",
): DiscoveredPlugin {
  return { kind: "valid", source, location: `/plugins/${manifest.id}`, manifest };
}

/** Packages fixed by the test. */
export class InMemoryPluginDiscovery implements PluginDiscovery {
  readonly #found: readonly DiscoveredPlugin[];

  constructor(found: readonly DiscoveredPlugin[] = []) {
    this.#found = found;
  }

  async discover(): Promise<readonly DiscoveredPlugin[]> {
    return this.#found;
  }
}

/** Plugin state in memory with the revision rule of the JSON adapter. */
export class InMemoryPluginStateRepository implements PluginStateRepository {
  #stored: Revisioned<readonly PluginStateRecord[]>;

  constructor(records: readonly PluginStateRecord[] = [], revision = records.length === 0 ? 0 : 1) {
    this.#stored = { value: records, revision };
  }

  get records(): readonly PluginStateRecord[] {
    return this.#stored.value;
  }

  async load(): Promise<Result<Revisioned<readonly PluginStateRecord[]>, DomainError>> {
    return ok(this.#stored);
  }

  async replace(
    records: readonly PluginStateRecord[],
    baseRevision: number,
  ): Promise<Result<Revisioned<readonly PluginStateRecord[]>, DomainError>> {
    if (baseRevision !== this.#stored.revision) {
      return err(
        domainError("CONFLICT", "The plugin state changed elsewhere", {
          currentRevision: this.#stored.revision,
        }),
      );
    }
    this.#stored = { value: records, revision: baseRevision + 1 };
    return ok(this.#stored);
  }
}

/** What a fake host does with a call: answer, fail, or never answer within the timeout. */
export type FakeCallBehaviour = (call: PluginHostCall) => Result<unknown, DomainError> | "timeout";

/**
 * Plugin hosts played by the test: records what the coordinator asks, answers the handshake with
 * `hello` (per plugin), answers calls with `behaviour`, and lets the test crash a host.
 */
export class FakePluginHostPool implements PluginHostPool {
  readonly activated: string[] = [];
  readonly released: string[] = [];
  readonly killed: string[] = [];
  readonly calls: PluginHostCall[] = [];
  readonly hello = new Map<string, Result<PluginHelloAnswer, DomainError>>();
  behaviour: FakeCallBehaviour = () => ok(undefined);
  /**
   * When set, every `activate` waits until the test settles it with {@link finishActivation}, in
   * the order they started; the host runs once its answer is `ok`.
   */
  deferActivations = false;
  readonly #deferred: ((answer: Result<PluginHelloAnswer, DomainError>) => void)[] = [];
  readonly #running = new Set<string>();
  #listener: (event: PluginHostEvent) => void = () => undefined;

  onEvent(listener: (event: PluginHostEvent) => void): void {
    this.#listener = listener;
  }

  async activate(spec: PluginHostSpec): Promise<Result<PluginHelloAnswer, DomainError>> {
    this.activated.push(spec.pluginId);
    const answer = this.deferActivations
      ? await new Promise<Result<PluginHelloAnswer, DomainError>>((resolve) => this.#deferred.push(resolve))
      : (this.hello.get(spec.pluginId) ?? ok({ sdkVersion: "0.1.0", requires: [], uses: [] }));
    if (answer.ok) this.#running.add(spec.pluginId);
    return answer;
  }

  /** Settles deferred activation `index` (0 for the first that started) with `answer`. */
  finishActivation(
    index: number,
    answer: Result<PluginHelloAnswer, DomainError> = ok({ sdkVersion: "0.1.0", requires: [], uses: [] }),
  ): void {
    const resolve = this.#deferred[index];
    if (resolve === undefined) throw new Error(`No deferred activation ${index}`);
    resolve(answer);
  }

  async call<C extends PluginGuestCall>(
    request: PluginHostCall<C>,
  ): Promise<Result<PluginGuestResults[C["method"]], DomainError>> {
    this.calls.push(request);
    if (!this.#running.has(request.pluginId)) {
      return err(domainError("PLUGIN_ERROR", "No host", { pluginId: request.pluginId }));
    }
    const outcome = this.behaviour(request);
    if (outcome === "timeout") {
      return err(domainError("PLUGIN_ERROR", "Timed out", { pluginId: request.pluginId, reason: "timeout" }));
    }
    // The test answers with the value the call's method returns.
    return outcome as Result<PluginGuestResults[C["method"]], DomainError>;
  }

  /** What `memoryUsage` reads, per plugin (absent: no reading); only while its host runs. */
  readonly memory = new Map<string, number>();

  async memoryUsage(pluginId: string): Promise<number | undefined> {
    return this.#running.has(pluginId) ? this.memory.get(pluginId) : undefined;
  }

  async release(pluginId: string): Promise<void> {
    this.released.push(pluginId);
    this.#end(pluginId, "stopped");
  }

  async kill(pluginId: string): Promise<void> {
    this.killed.push(pluginId);
    this.#end(pluginId, "stopped");
  }

  async stopAll(): Promise<void> {
    for (const pluginId of [...this.#running]) this.#end(pluginId, "stopped");
  }

  /** The host of `pluginId` dies on its own. */
  crash(pluginId: string, reason: "crashed" | "protocolError" = "crashed"): void {
    this.#end(pluginId, reason);
  }

  isRunning(pluginId: string): boolean {
    return this.#running.has(pluginId);
  }

  #end(pluginId: string, reason: "stopped" | "crashed" | "protocolError"): void {
    if (!this.#running.delete(pluginId)) return;
    this.#listener({ type: "exited", pluginIds: [pluginId], reason });
  }
}

/** Plugin key-value data in memory, keyed like the `plugin_kv` table. */
export class InMemoryPluginKvStore implements PluginKvStore {
  readonly #values = new Map<string, unknown>();

  async get(pluginId: string, scope: PluginKvScope, key: string): Promise<Result<unknown, DomainError>> {
    return ok(this.#values.get(kvKey(pluginId, scope, key)));
  }

  async set(
    pluginId: string,
    scope: PluginKvScope,
    key: string,
    value: unknown,
  ): Promise<Result<void, DomainError>> {
    this.#values.set(kvKey(pluginId, scope, key), JSON.parse(JSON.stringify(value)) as unknown);
    return ok();
  }

  async delete(pluginId: string, scope: PluginKvScope, key: string): Promise<Result<void, DomainError>> {
    this.#values.delete(kvKey(pluginId, scope, key));
    return ok();
  }

  async deletePlugin(pluginId: string): Promise<Result<void, DomainError>> {
    for (const stored of [...this.#values.keys()]) {
      if (stored.startsWith(JSON.stringify([pluginId]).slice(0, -1))) this.#values.delete(stored);
    }
    return ok();
  }

  async list(
    pluginId: string,
    scope: PluginKvScope,
    prefix = "",
  ): Promise<Result<readonly string[], DomainError>> {
    const start = kvKey(pluginId, scope, "");
    return ok(
      [...this.#values.keys()]
        .filter((stored) => stored.startsWith(start))
        .map((stored) => stored.slice(start.length))
        .filter((key) => key.startsWith(prefix))
        .sort(),
    );
  }
}

function kvKey(pluginId: string, scope: PluginKvScope, key: string): string {
  return JSON.stringify([pluginId, scope.kind, scope.kind === "user" ? scope.ownerId : ""]).concat(key);
}

/** Plugin settings in memory, with revisions like the JSON files (ADR-0019). */
export class InMemoryPluginSettingsRepository implements PluginSettingsRepository {
  readonly #settings = new Map<string, Revisioned<PluginSettingsValues>>();

  async get(pluginId: string): Promise<Result<Revisioned<PluginSettingsValues>, DomainError>> {
    return ok(this.#settings.get(pluginId) ?? { value: {}, revision: 0 });
  }

  async update(
    pluginId: string,
    change: PluginSettingsChange,
    baseRevision: number,
  ): Promise<Result<Revisioned<PluginSettingsValues>, DomainError>> {
    const current = this.#settings.get(pluginId) ?? { value: {}, revision: 0 };
    if (current.revision !== baseRevision) {
      return err(
        domainError("CONFLICT", "The plugin settings changed meanwhile", {
          currentRevision: current.revision,
        }),
      );
    }
    const value: Record<string, unknown> = { ...current.value, ...change.set };
    for (const key of change.remove) delete value[key];
    const next = { value, revision: current.revision + 1 };
    this.#settings.set(pluginId, next);
    return ok(next);
  }
}
