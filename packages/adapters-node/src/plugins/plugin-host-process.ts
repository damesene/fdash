import type { ManagedProcess, PluginHelloAnswer, PluginHostExitReason } from "@fdash/application";
import { type PluginHostToCore, PluginHostToCoreSchema } from "@fdash/contracts";
import { type DomainError, domainError, err, ok, type Result } from "@fdash/domain";
import type { PoolTimers } from "../process/worker-pool-options.ts";

interface PendingCall {
  readonly resolve: (result: Result<unknown, DomainError>) => void;
  readonly timer: unknown;
}

/**
 * The core's side of one plugin host process: the handshake, JSON-RPC calls with timeouts, log
 * lines, validation of every message (an invalid one kills the host) and the exit. Process
 * mechanics only; `ForkPluginHostPool` owns the hosts.
 */
export class PluginHostProcess {
  readonly pluginId: string;
  readonly #child: ManagedProcess;
  readonly #timers: PoolTimers;
  readonly #pending = new Map<number, PendingCall>();
  readonly exited: Promise<PluginHostExitReason>;
  #nextId = 1;
  #protocolError = false;
  #stopRequested = false;
  #done = false;
  #hello: ((result: Result<PluginHelloAnswer, DomainError>) => void) | undefined;
  #onLog: (level: "debug" | "info" | "warn" | "error", message: string) => void = () => undefined;

  constructor(pluginId: string, child: ManagedProcess, timers: PoolTimers) {
    this.pluginId = pluginId;
    this.#child = child;
    this.#timers = timers;
    child.onMessage((message) => this.#receive(message));
    this.exited = new Promise((resolve) => {
      child.onExit(() => {
        this.#done = true;
        const reason: PluginHostExitReason = this.#protocolError
          ? "protocolError"
          : this.#stopRequested
            ? "stopped"
            : "crashed";
        this.#hello?.(err(failure(this.pluginId, "The plugin host ended during the handshake", reason)));
        for (const [id, call] of this.#pending) {
          this.#timers.clearTimeout(call.timer);
          call.resolve(err(failure(this.pluginId, "The plugin host ended during the call", reason)));
          this.#pending.delete(id);
        }
        resolve(reason);
      });
    });
  }

  get running(): boolean {
    return !this.#done;
  }

  onLog(listener: (level: "debug" | "info" | "warn" | "error", message: string) => void): void {
    this.#onLog = listener;
  }

  /** Sends `hello` and waits for the plugin's answer, at most `timeoutMs`. */
  handshake(
    hello: {
      readonly hostVersion: string;
      readonly sdkVersions: readonly string[];
      readonly capabilities: readonly string[];
    },
    timeoutMs: number,
  ): Promise<Result<PluginHelloAnswer, DomainError>> {
    return new Promise((resolve) => {
      const timer = this.#timers.setTimeout(() => {
        this.#hello = undefined;
        resolve(err(failure(this.pluginId, "The plugin did not answer the handshake in time", "timeout")));
      }, timeoutMs);
      this.#hello = (result) => {
        this.#timers.clearTimeout(timer);
        this.#hello = undefined;
        resolve(result);
      };
      this.#child.send({
        type: "hello",
        hostVersion: hello.hostVersion,
        sdkVersions: [...hello.sdkVersions],
        capabilities: [...hello.capabilities],
      });
    });
  }

  /** A JSON-RPC call; `PLUGIN_ERROR` with `details.reason: "timeout"` when no answer comes in time. */
  call(method: string, params: unknown, timeoutMs: number): Promise<Result<unknown, DomainError>> {
    if (this.#done)
      return Promise.resolve(err(failure(this.pluginId, "The plugin host is not running", "stopped")));
    const id = this.#nextId;
    this.#nextId += 1;
    return new Promise((resolve) => {
      const timer = this.#timers.setTimeout(() => {
        this.#pending.delete(id);
        resolve(err(failure(this.pluginId, `The plugin did not answer '${method}' in time`, "timeout")));
      }, timeoutMs);
      this.#pending.set(id, { resolve, timer });
      if (!this.#child.send({ jsonrpc: "2.0", id, method, params })) {
        this.#timers.clearTimeout(timer);
        this.#pending.delete(id);
        resolve(err(failure(this.pluginId, "The plugin host is not reachable", "stopped")));
      }
    });
  }

  /** Asks the host to end by closing the link; the caller escalates with `kill` if needed. */
  requestStop(): void {
    this.#stopRequested = true;
    this.#child.close();
  }

  kill(signal: "SIGTERM" | "SIGKILL"): void {
    this.#stopRequested ||= !this.#protocolError;
    this.#child.kill(signal);
  }

  #receive(raw: unknown): void {
    const parsed = PluginHostToCoreSchema.safeParse(raw);
    if (!parsed.success) {
      this.#protocolError = true;
      this.#child.kill("SIGKILL");
      return;
    }
    const message: PluginHostToCore = parsed.data;
    if ("jsonrpc" in message) {
      const pending = typeof message.id === "number" ? this.#pending.get(message.id) : undefined;
      if (pending === undefined) return;
      this.#pending.delete(message.id as number);
      this.#timers.clearTimeout(pending.timer);
      pending.resolve(
        "error" in message
          ? err(
              domainError("PLUGIN_ERROR", message.error.message, {
                pluginId: this.pluginId,
                reason: "failed",
              }),
            )
          : ok(message.result),
      );
      return;
    }
    switch (message.type) {
      case "helloReply":
        this.#hello?.(ok({ sdkVersion: message.sdkVersion, requires: message.requires, uses: message.uses }));
        return;
      case "loadFailed":
        this.#hello?.(err(failure(this.pluginId, message.message, "loadFailed")));
        return;
      case "log":
        this.#onLog(message.level, message.message);
        return;
    }
  }
}

function failure(pluginId: string, message: string, reason: string): DomainError {
  return domainError("PLUGIN_ERROR", message, { pluginId, reason });
}
