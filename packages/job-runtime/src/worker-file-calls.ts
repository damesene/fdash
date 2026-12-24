import type { WorkerToSupervisor } from "@fdash-app/contracts";

/** How the worker's roots call the filesystem, as the supervisor said (ADR-0039). */
export interface WorkerFileCalls {
  readonly synchronous: boolean;
  /** Logs that the calls to a root are slow and go on asynchronously. */
  readonly onSlow: (rootId: string) => void;
}

export function workerFileCalls(
  synchronous: boolean,
  send: (message: WorkerToSupervisor) => void,
): WorkerFileCalls {
  return {
    synchronous,
    onSlow: (rootId) =>
      send({
        type: "log",
        level: "info",
        message: "This root answers slowly; file calls to it are asynchronous from now on",
        fields: { rootId },
      }),
  };
}
