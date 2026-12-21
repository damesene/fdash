import { type DomainError, domainError, err, ok, type PluginId, type Result } from "@fdash/domain";
import type { PluginManifestInfo } from "../plugins/plugin-manifest.ts";
import type { DiscoveredPlugin, PluginDiscovery } from "../ports/plugin-discovery.ts";
import type {
  PluginHelloAnswer,
  PluginHostCall,
  PluginHostEvent,
  PluginHostPool,
  PluginHostSpec,
} from "../ports/plugin-host-pool.ts";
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
      columns: [],
      forms: [],
      reports: [],
      fileTypes: [],
      vfsProviders: [],
      operations: [],
      viewers: [],
      sidePanels: [],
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
  behaviour: FakeCallBehaviour = () => ok(null);
  readonly #running = new Set<string>();
  #listener: (event: PluginHostEvent) => void = () => undefined;

  onEvent(listener: (event: PluginHostEvent) => void): void {
    this.#listener = listener;
  }

  async activate(spec: PluginHostSpec): Promise<Result<PluginHelloAnswer, DomainError>> {
    this.activated.push(spec.pluginId);
    const answer = this.hello.get(spec.pluginId) ?? ok({ sdkVersion: "0.1.0", requires: [], uses: [] });
    if (answer.ok) this.#running.add(spec.pluginId);
    return answer;
  }

  async call(request: PluginHostCall): Promise<Result<unknown, DomainError>> {
    this.calls.push(request);
    if (!this.#running.has(request.pluginId)) {
      return err(domainError("PLUGIN_ERROR", "No host", { pluginId: request.pluginId }));
    }
    const outcome = this.behaviour(request);
    return outcome === "timeout"
      ? err(domainError("PLUGIN_ERROR", "Timed out", { pluginId: request.pluginId, reason: "timeout" }))
      : outcome;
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
