import type { Logger, ProcessLauncher } from "@fdash/application";
import { WORKER_PROTOCOL_VERSION, type WorkerJob, WorkerToSupervisorSchema } from "@fdash/contracts";

export interface CleanupWorkerOptions {
  readonly launcher: ProcessLauncher;
  readonly workerEntry: string;
  readonly runtimeArgs?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly logger: Logger;
  readonly timers: {
    setTimeout(callback: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
  };
  readonly heartbeatIntervalMs: number;
  readonly heartbeatTimeoutMs: number;
  /** Marks the command line, like a job worker's (`--fdash-job=<id>`). */
  readonly jobArg: string;
}

/**
 * Runs one `cleanup` job in a worker process (P-8): the partial files of jobs interrupted by a
 * server restart are searched and removed there, not in the server (principle 3), and the server
 * listens meanwhile (brief 14 item 9). Supervised like a job worker: every message validated, the
 * heartbeat timeout enforced, killed on a protocol error. Resolves when the process has ended,
 * whatever happened; failures are logged, never thrown.
 */
export function runCleanupWorker(
  options: CleanupWorkerOptions,
  job: Extract<WorkerJob, { kind: "cleanup" }>,
): Promise<void> {
  return new Promise((resolve) => {
    const fields = { cleanupJobId: job.id };
    let child: ReturnType<ProcessLauncher["spawn"]>;
    try {
      child = options.launcher.spawn({
        entry: options.workerEntry,
        args: [`${options.jobArg}${job.id}`],
        ...(options.runtimeArgs === undefined ? {} : { runtimeArgs: options.runtimeArgs }),
        ...(options.env === undefined ? {} : { env: options.env }),
      });
    } catch (error) {
      options.logger.warn("The cleanup worker could not be started", { ...fields, reason: String(error) });
      resolve();
      return;
    }
    let heartbeat: unknown;
    let ended = false;
    const kill = (message: string) => {
      options.logger.warn(message, fields);
      child.kill("SIGKILL");
    };
    const arm = () => {
      if (heartbeat !== undefined) options.timers.clearTimeout(heartbeat);
      heartbeat = options.timers.setTimeout(() => {
        if (!ended) kill("The cleanup worker stopped responding; killing it");
      }, options.heartbeatTimeoutMs);
    };
    child.onMessage((raw) => {
      if (ended) return;
      const parsed = WorkerToSupervisorSchema.safeParse(raw);
      if (!parsed.success) {
        kill("The cleanup worker sent an invalid message");
        return;
      }
      arm();
      const message = parsed.data;
      switch (message.type) {
        case "ready":
          child.send({
            type: "start",
            protocolVersion: WORKER_PROTOCOL_VERSION,
            job,
            heartbeatIntervalMs: options.heartbeatIntervalMs,
          });
          return;
        case "heartbeat":
          return;
        case "log":
          options.logger[message.level](message.message, { ...(message.fields ?? {}), ...fields });
          return;
        case "result":
          if (message.status !== "succeeded") {
            options.logger.warn("The cleanup of interrupted jobs did not finish", {
              ...fields,
              status: message.status,
              ...(message.error === undefined ? {} : { code: message.error.code }),
            });
          }
          return;
        case "nextCompletedSteps":
        case "progress":
        case "stepStarted":
        case "stepsDone":
        case "question":
        case "partialFile":
        case "outputDone":
          kill("The cleanup worker sent a message a cleanup does not use");
      }
    });
    child.onExit(() => {
      if (ended) return;
      ended = true;
      if (heartbeat !== undefined) options.timers.clearTimeout(heartbeat);
      resolve();
    });
    arm();
  });
}
