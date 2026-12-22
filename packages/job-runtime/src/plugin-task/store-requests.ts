import { type RuntimeOutcome, runtimeError } from "@fdash-app/adapters-node";
import type { PluginStoreRequest } from "@fdash-app/application";
import { pluginRuntime, type WorkerToSupervisor } from "@fdash-app/contracts";

/** The supervisor's answer to a `storeRequest`. */
export interface StoreResultMessage {
  readonly requestId: number;
  readonly result?: unknown;
  readonly error?: { readonly code: string; readonly message: string } | undefined;
}

/**
 * A plugin task's `kv` and `settings` requests, forwarded to the server (the only writer,
 * principle 5) and matched with their `storeResult` answers by request id.
 */
export class StoreRequests {
  readonly #send: (message: WorkerToSupervisor) => void;
  readonly #pending = new Map<number, (outcome: RuntimeOutcome) => void>();
  #next = 0;
  #closed = false;

  constructor(send: (message: WorkerToSupervisor) => void) {
    this.#send = send;
  }

  request(request: PluginStoreRequest): Promise<RuntimeOutcome> {
    if (this.#closed)
      return Promise.resolve({ ok: false, error: runtimeError("cancelled", "The task ended") });
    const requestId = this.#next;
    this.#next += 1;
    return new Promise((resolve) => {
      this.#pending.set(requestId, resolve);
      this.#send({
        type: "storeRequest",
        requestId,
        request: JSON.parse(JSON.stringify(request)) as Extract<
          WorkerToSupervisor,
          { type: "storeRequest" }
        >["request"],
      });
    });
  }

  settle(message: StoreResultMessage): void {
    const resolve = this.#pending.get(message.requestId);
    if (resolve === undefined) return;
    this.#pending.delete(message.requestId);
    if (message.error === undefined) {
      resolve({ ok: true, value: message.result ?? null });
      return;
    }
    const code = pluginRuntime.ErrorCodeSchema.safeParse(message.error.code);
    resolve({
      ok: false,
      error: runtimeError(code.success ? code.data : "pluginError", message.error.message),
    });
  }

  /** Fails what is still waiting; the task is over. */
  close(): void {
    this.#closed = true;
    for (const resolve of this.#pending.values())
      resolve({ ok: false, error: runtimeError("cancelled", "The task ended") });
    this.#pending.clear();
  }
}
