import {
  type DomainError,
  domainError,
  err,
  ok,
  parseVersion,
  type Result,
  type UserIdentity,
} from "@fdash-app/domain";
import type { Clock } from "../ports/clock.ts";
import type { Logger } from "../ports/logger.ts";
import type {
  PluginGuestCall,
  PluginGuestResults,
  PluginHelloAnswer,
  PluginHostEvent,
  PluginHostPool,
  PluginHostSpec,
} from "../ports/plugin-host-pool.ts";
import type { PluginHostOffer } from "./check-manifest.ts";
import { type CrashPolicy, recordFailure } from "./crash-policy.ts";

/** What the coordinator needs from the plugin manager. */
export interface PluginDirectory {
  hostSpec(id: string): Result<PluginHostSpec, DomainError>;
  autoDisable(id: string, reason: string, crashCount: number): Promise<Result<unknown, DomainError>>;
  fail(id: string, reason: string): Promise<Result<unknown, DomainError>>;
}

export interface PluginHostLimits {
  /** Per-call timeout (brief 8.1: default 5 s). */
  readonly callTimeoutMs: number;
  /**
   * Timeout of `vfs.open`, which reads an archive's index (a large central directory takes longer
   * than an ordinary call); `callTimeoutMs` when absent.
   */
  readonly openTimeoutMs?: number;
  /** A host without calls for this long is stopped (brief 8.4: default 5 minutes). */
  readonly idleMs: number;
  readonly crashPolicy: CrashPolicy;
}

export interface PluginHostCoordinatorDeps {
  readonly pool: PluginHostPool;
  readonly plugins: PluginDirectory;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly offer: PluginHostOffer;
  readonly limits: PluginHostLimits;
}

type Slot =
  | { readonly phase: "activating"; readonly ready: Promise<Result<void, DomainError>> }
  | { readonly phase: "active"; lastUsed: number; inFlight: number };

interface Health {
  history: readonly number[];
  retryAt: number;
}

/**
 * Lifecycle of plugin hosts (brief 8.4, 8.10, ADR-0011): activates a plugin on its first call
 * (start, handshake, the plugin's `activate`), stops idle hosts (`sweepIdle`, run periodically by
 * the composition root), restarts crashed hosts lazily after a backoff, kills a host whose call hung
 * until its timeout, and asks the manager to disable a plugin after repeated failures or to fail it
 * when its handshake shows it cannot run here. Pure coordination over `PluginHostPool`: no
 * processes, no timers; time comes from the `Clock`.
 */
export class PluginHostCoordinator {
  readonly #deps: PluginHostCoordinatorDeps;
  readonly #slots = new Map<string, Slot>();
  readonly #health = new Map<string, Health>();
  /** Plugins the coordinator is stopping: their exit is not a crash. */
  readonly #stopping = new Set<string>();

  constructor(deps: PluginHostCoordinatorDeps) {
    this.#deps = deps;
    deps.pool.onEvent((event) => this.#onEvent(event));
  }

  /**
   * Calls a method of a plugin's server code, activating the plugin first when needed. Never
   * throws; plugin failures are `PLUGIN_ERROR` (`details.reason`: `timeout`, `restarting` with
   * `retryAfterMs`, `handshake`, ...), a plugin that is not enabled is `PLUGIN_ERROR` with its status.
   */
  async call<C extends PluginGuestCall>(
    pluginId: string,
    call: C,
    caller: UserIdentity,
  ): Promise<Result<PluginGuestResults[C["method"]], DomainError>> {
    const active = await this.#ensureActive(pluginId, caller, call);
    if (!active.ok) return active;
    const slot = this.#slots.get(pluginId);
    if (slot?.phase !== "active") return err(pluginError(pluginId, "The plugin stopped", "stopped"));
    slot.inFlight += 1;
    const result = await this.#deps.pool.call({
      pluginId,
      call,
      caller: { userId: caller.id, displayName: caller.displayName },
      timeoutMs:
        call.method === "vfs.open"
          ? (this.#deps.limits.openTimeoutMs ?? this.#deps.limits.callTimeoutMs)
          : this.#deps.limits.callTimeoutMs,
    });
    slot.inFlight -= 1;
    slot.lastUsed = this.#deps.clock.now();
    if (!result.ok && result.error.details?.reason === "timeout") {
      this.#deps.logger.warn("Plugin call timed out; stopping its host", { pluginId, method: call.method });
      await this.#stop(pluginId, "kill");
      await this.#failure(pluginId, "timed out");
    }
    return result;
  }

  /**
   * Keeps an active plugin's host from idle shutdown while work started by a call goes on after it
   * returned (a file streaming out of a mount). Returns the release; idempotent.
   */
  lease(pluginId: string): () => void {
    const slot = this.#slots.get(pluginId);
    if (slot?.phase !== "active") return () => undefined;
    slot.inFlight += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      slot.inFlight -= 1;
      slot.lastUsed = this.#deps.clock.now();
    };
  }

  /** Whether the plugin's host is running (activated). */
  isActive(pluginId: string): boolean {
    return this.#slots.get(pluginId)?.phase === "active";
  }

  /** Stops a plugin's host (disable, removal); forgets its failures. */
  async stop(pluginId: string): Promise<void> {
    this.#health.delete(pluginId);
    await this.#stop(pluginId, "release");
  }

  /** Stops hosts without calls for longer than the idle limit. */
  async sweepIdle(): Promise<void> {
    const now = this.#deps.clock.now();
    const idle = [...this.#slots].filter(
      ([, slot]) =>
        slot.phase === "active" && slot.inFlight === 0 && now - slot.lastUsed >= this.#deps.limits.idleMs,
    );
    for (const [pluginId] of idle) {
      this.#deps.logger.info("Stopping idle plugin host", { pluginId });
      await this.#stop(pluginId, "release");
    }
  }

  /** Stops every host; called once at shutdown. */
  async stopAll(): Promise<void> {
    for (const pluginId of this.#slots.keys()) this.#stopping.add(pluginId);
    this.#slots.clear();
    await this.#deps.pool.stopAll();
  }

  async #ensureActive(
    pluginId: string,
    caller: UserIdentity,
    call: PluginGuestCall,
  ): Promise<Result<void, DomainError>> {
    const slot = this.#slots.get(pluginId);
    if (slot?.phase === "active") return ok(undefined);
    if (slot?.phase === "activating") return slot.ready;
    const spec = this.#deps.plugins.hostSpec(pluginId);
    if (!spec.ok) return spec;
    const retryAfterMs = (this.#health.get(pluginId)?.retryAt ?? 0) - this.#deps.clock.now();
    if (retryAfterMs > 0) {
      return err(
        domainError("PLUGIN_ERROR", `Plugin '${pluginId}' is restarting after a crash`, {
          pluginId,
          reason: "restarting",
          retryAfterMs,
        }),
      );
    }
    const ready = this.#activate(spec.value, caller, activationEvent(call));
    this.#slots.set(pluginId, { phase: "activating", ready });
    return ready;
  }

  async #activate(
    spec: PluginHostSpec,
    caller: UserIdentity,
    event: string,
  ): Promise<Result<void, DomainError>> {
    const { pluginId } = spec;
    const settle = (result: Result<void, DomainError>) => {
      if (this.#slots.get(pluginId)?.phase === "activating") {
        if (result.ok) {
          this.#slots.set(pluginId, { phase: "active", lastUsed: this.#deps.clock.now(), inFlight: 0 });
        } else {
          this.#slots.delete(pluginId);
        }
      }
      return result;
    };
    const hello = await this.#deps.pool.activate(spec);
    if (!hello.ok) {
      await this.#failure(pluginId, hello.error.message);
      return settle(hello);
    }
    const refusal = incompatibility(hello.value, this.#deps.offer);
    if (refusal !== undefined) {
      this.#deps.logger.warn("Plugin refused at the handshake", { pluginId, reason: refusal });
      this.#slots.delete(pluginId);
      await this.#stop(pluginId, "release");
      await this.#deps.plugins.fail(pluginId, refusal);
      return err(domainError("PLUGIN_ERROR", refusal, { pluginId, reason: "handshake" }));
    }
    const activated = await this.#deps.pool.call({
      pluginId,
      call: { method: "lifecycle.activate", event },
      caller: { userId: caller.id, displayName: caller.displayName },
      timeoutMs: this.#deps.limits.callTimeoutMs,
    });
    if (!activated.ok) {
      settle(activated);
      await this.#stop(pluginId, "kill");
      await this.#failure(pluginId, activated.error.message);
      return activated;
    }
    return settle(ok(undefined));
  }

  async #stop(pluginId: string, how: "release" | "kill"): Promise<void> {
    this.#slots.delete(pluginId);
    this.#stopping.add(pluginId);
    try {
      await (how === "kill" ? this.#deps.pool.kill(pluginId) : this.#deps.pool.release(pluginId));
    } finally {
      this.#stopping.delete(pluginId);
    }
  }

  #onEvent(event: PluginHostEvent): void {
    if (event.type === "log") {
      this.#deps.logger.child({ pluginId: event.pluginId })[event.level](event.message);
      return;
    }
    for (const pluginId of event.pluginIds) {
      // A host that dies while activating is reported by `activate` itself, so it counts once.
      if (this.#stopping.has(pluginId) || this.#slots.get(pluginId)?.phase === "activating") continue;
      this.#slots.delete(pluginId);
      if (event.reason !== "stopped") {
        this.#deps.logger.warn("Plugin host ended unexpectedly", { pluginId, reason: event.reason });
        void this.#failure(pluginId, event.reason === "crashed" ? "crashed" : "sent an invalid message");
      }
    }
  }

  /** Counts a failure: backoff before the next start, auto-disable after too many (brief 8.10). */
  async #failure(pluginId: string, what: string): Promise<void> {
    const now = this.#deps.clock.now();
    const policy = this.#deps.limits.crashPolicy;
    const verdict = recordFailure(this.#health.get(pluginId)?.history ?? [], now, policy);
    this.#health.set(pluginId, { history: verdict.history, retryAt: verdict.retryAt });
    if (!verdict.disable) return;
    this.#health.delete(pluginId);
    const minutes = Math.round(policy.windowMs / 60_000);
    const reason = `Disabled after ${verdict.history.length} failures within ${minutes} minutes (last: ${what})`;
    this.#deps.logger.error("Plugin disabled after repeated failures", { pluginId, reason });
    const disabled = await this.#deps.plugins.autoDisable(pluginId, reason, verdict.history.length);
    if (!disabled.ok) {
      this.#deps.logger.error("Could not store the disabled plugin", {
        pluginId,
        error: disabled.error.message,
      });
    }
  }
}

/** The activation event (brief 8.4) a call starts its plugin with: `onCommand:<id>`, ... */
function activationEvent(call: PluginGuestCall): string {
  if (call.method === "commands.invoke") return `onCommand:${call.commandId}`;
  if (call.method === "vfs.open") return `onVfsProvider:${call.providerId}`;
  if (call.method === "columns.compute") return `onColumn:${call.columnId}`;
  return "onStartup";
}

function pluginError(pluginId: string, message: string, reason: string): DomainError {
  return domainError("PLUGIN_ERROR", message, { pluginId, reason });
}

/**
 * Why a plugin's handshake answer rules it out (ADR-0020), or `undefined`: a required capability is
 * missing, or the plugin was built against an SDK line this host does not implement (same major;
 * for `0.x`, same minor).
 */
export function incompatibility(answer: PluginHelloAnswer, offer: PluginHostOffer): string | undefined {
  const missing = answer.requires.filter((name) => !offer.capabilities.includes(name));
  if (missing.length > 0) return `Requires capabilities this fdash does not offer: ${missing.join(", ")}`;
  const built = parseVersion(answer.sdkVersion);
  const line = (version: { major: number; minor: number }) =>
    version.major > 0 ? `${version.major}` : `0.${version.minor}`;
  const compatible =
    built !== undefined &&
    offer.sdkVersions.some((version) => {
      const parsed = parseVersion(version);
      return parsed !== undefined && line(parsed) === line(built);
    });
  return compatible
    ? undefined
    : `Built against SDK ${answer.sdkVersion}; this fdash implements ${offer.sdkVersions.join(", ")}`;
}
