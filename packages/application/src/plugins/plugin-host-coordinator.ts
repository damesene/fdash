import { type DomainError, domainError, err, ok, type Result, type UserIdentity } from "@fdash-app/domain";
import type { Clock } from "../ports/clock.ts";
import type { Logger } from "../ports/logger.ts";
import type {
  PluginGuestCall,
  PluginGuestResults,
  PluginHostEvent,
  PluginHostPool,
  PluginHostSpec,
} from "../ports/plugin-host-pool.ts";
import type { PluginHostOffer } from "./check-manifest.ts";
import { type CrashPolicy, recordFailure } from "./crash-policy.ts";
import { exceedsLimit, recordRecycle } from "./memory-recycling.ts";
import { incompatibility } from "./plugin-compatibility.ts";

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
  /**
   * Timeout of `renditions.render`, which decodes a whole image (ADR-0034); `callTimeoutMs` when
   * absent.
   */
  readonly renderTimeoutMs?: number;
  /** A host without calls for this long is stopped (brief 8.4: default 5 minutes). */
  readonly idleMs: number;
  readonly crashPolicy: CrashPolicy;
  /**
   * A host whose resident set is above this many bytes after its calls is started afresh before
   * the next one (`plugins.recycleAboveMegabytes`); never recycled for memory when absent.
   */
  readonly recycleAboveBytes?: number;
}

export interface PluginHostCoordinatorDeps {
  readonly pool: PluginHostPool;
  readonly plugins: PluginDirectory;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly offer: PluginHostOffer;
  readonly limits: PluginHostLimits;
}

/**
 * A plugin's host as the coordinator sees it. A slot is replaced, never reused: a call or an
 * activation that finds another slot than its own learns that its host was stopped meanwhile.
 */
type Slot =
  | { readonly phase: "activating"; ready: Promise<Result<void, DomainError>> }
  | { readonly phase: "active"; lastUsed: number; inFlight: number; checking: boolean };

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
  /** Times each plugin's host was recycled for its memory, within the crash policy's window. */
  readonly #recycles = new Map<string, readonly number[]>();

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
      timeoutMs: this.#timeoutOf(call.method),
    });
    slot.inFlight -= 1;
    slot.lastUsed = this.#deps.clock.now();
    // One hang is one failure: concurrent calls to a hung host each time out, but only the first
    // still finds the host it ran on; the others see it stopped already (M5-4).
    if (!result.ok && result.error.details?.reason === "timeout" && this.#slots.get(pluginId) === slot) {
      this.#deps.logger.warn("Plugin call timed out; stopping its host", { pluginId, method: call.method });
      await this.#stop(pluginId, "kill");
      await this.#failure(pluginId, "timed out");
    } else {
      this.#afterCalls(pluginId, slot);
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
      this.#afterCalls(pluginId, slot);
    };
  }

  /**
   * Stops a plugin's host without counting a failure, so the next call starts a fresh one: the
   * rendition plugin's host after a failed render, since a WebAssembly codec's memory never
   * shrinks and may be left in a bad state (ADR-0034).
   */
  async recycle(pluginId: string): Promise<void> {
    if (this.#slots.get(pluginId)?.phase !== "active") return;
    await this.#stop(pluginId, "kill");
  }

  #timeoutOf(method: PluginGuestCall["method"]): number {
    const { limits } = this.#deps;
    if (method === "vfs.open") return limits.openTimeoutMs ?? limits.callTimeoutMs;
    if (method === "renditions.render") return limits.renderTimeoutMs ?? limits.callTimeoutMs;
    return limits.callTimeoutMs;
  }

  /** Once no call of the host runs any more: checks its memory (in the background). */
  #afterCalls(pluginId: string, slot: Extract<Slot, { phase: "active" }>): void {
    if (slot.inFlight > 0 || slot.checking || this.#deps.limits.recycleAboveBytes === undefined) return;
    void this.#checkMemory(pluginId, slot);
  }

  /**
   * Recycles a host above the memory limit, between calls only: a call that started while the
   * reading was taken keeps its host (its own end checks again). Not a failure; a host that keeps
   * exceeding is reported (`memory-recycling.ts`).
   */
  async #checkMemory(pluginId: string, slot: Extract<Slot, { phase: "active" }>): Promise<void> {
    const limit = this.#deps.limits.recycleAboveBytes;
    slot.checking = true;
    try {
      const bytes = await this.#deps.pool.memoryUsage(pluginId);
      if (!exceedsLimit(bytes, limit) || slot.inFlight > 0 || this.#slots.get(pluginId) !== slot) return;
      const megabytes = (value: number | undefined) => Math.round((value ?? 0) / 2 ** 20);
      this.#deps.logger.warn("Plugin host above its memory limit; starting it afresh", {
        pluginId,
        residentMegabytes: megabytes(bytes),
        limitMegabytes: megabytes(limit),
      });
      const now = this.#deps.clock.now();
      const verdict = recordRecycle(
        this.#recycles.get(pluginId) ?? [],
        now,
        this.#deps.limits.crashPolicy.windowMs,
      );
      this.#recycles.set(pluginId, verdict.history);
      if (verdict.reportCount > 0) {
        this.#deps.logger.error("Plugin host keeps exceeding its memory limit", {
          pluginId,
          recycles: verdict.reportCount,
          limitMegabytes: megabytes(limit),
        });
      }
      await this.#stop(pluginId, "release");
    } finally {
      slot.checking = false;
    }
  }

  /** Whether the plugin's host is running (activated). */
  isActive(pluginId: string): boolean {
    return this.#slots.get(pluginId)?.phase === "active";
  }

  /** Stops a plugin's host (disable, removal); forgets its failures. */
  async stop(pluginId: string): Promise<void> {
    this.#health.delete(pluginId);
    this.#recycles.delete(pluginId);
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
    // `ready` is set right below, before anything else can see the slot.
    const starting: Extract<Slot, { phase: "activating" }> = {
      phase: "activating",
      ready: Promise.resolve(ok()),
    };
    this.#slots.set(pluginId, starting);
    starting.ready = this.#activate(spec.value, caller, activationEvent(call), starting);
    return starting.ready;
  }

  /**
   * Activates a plugin for `slot`. When the slot is no longer the plugin's (the plugin was stopped
   * meanwhile, and maybe activated again), the outcome changes nothing: no failure is counted, no
   * later slot is touched, and a host this activation started is released unless a newer one took
   * its place (M5-9).
   */
  async #activate(
    spec: PluginHostSpec,
    caller: UserIdentity,
    event: string,
    slot: Slot,
  ): Promise<Result<void, DomainError>> {
    const { pluginId } = spec;
    const current = () => this.#slots.get(pluginId) === slot;
    const superseded = async (): Promise<Result<void, DomainError>> => {
      if (this.#slots.get(pluginId) === undefined) await this.#stop(pluginId, "release");
      return err(pluginError(pluginId, "The plugin was stopped while it started", "stopped"));
    };
    const hello = await this.#deps.pool.activate(spec);
    if (!current()) return hello.ok ? superseded() : hello;
    if (!hello.ok) {
      this.#slots.delete(pluginId);
      await this.#failure(pluginId, hello.error.message);
      return hello;
    }
    const refusal = incompatibility(hello.value, this.#deps.offer);
    if (refusal !== undefined) {
      this.#deps.logger.warn("Plugin refused at the handshake", { pluginId, reason: refusal });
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
    if (!current()) return activated.ok ? superseded() : activated;
    if (!activated.ok) {
      await this.#stop(pluginId, "kill");
      await this.#failure(pluginId, activated.error.message);
      return activated;
    }
    this.#slots.set(pluginId, {
      phase: "active",
      lastUsed: this.#deps.clock.now(),
      inFlight: 0,
      checking: false,
    });
    return ok();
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
  if (call.method === "renditions.render") return `onRendition:${call.renditionId}`;
  return "onStartup";
}

function pluginError(pluginId: string, message: string, reason: string): DomainError {
  return domainError("PLUGIN_ERROR", message, { pluginId, reason });
}
