import type { Logger, ProcessLauncher } from "@fdash-app/application";
import { WORKER_PROTOCOL_VERSION, type WorkerJob, WorkerToSupervisorSchema } from "@fdash-app/contracts";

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
  readonly synchronousFileCalls: boolean;
  readonly heartbeatTimeoutMs: number;
  /**
   * The longest the cleanup may take (R-B1). A walk stuck in a blocked file system call keeps
   * sending heartbeats from its timer; after this limit the worker is killed and the promise
   * resolves at once, so jobs that wait for the cleanup are never held for ever.
   */
  readonly timeLimitMs: number;
  /** Marks the command line, like a job worker's (`--fdash-job=<id>`). */
  readonly jobArg: string;
}

/**
 * Runs one `cleanup` job in a worker process (P-8): the partial files of jobs interrupted by a
 * server restart are searched and removed there, not in the server (principle 3), and the server
 * listens meanwhile (brief 14 item 9). Supervised like a job worker: every message validated, the
 * heartbeat timeout enforced, killed on a protocol error. Resolves when the process has ended,
 * with whether it removed everything it was asked to, or when the overall time limit has passed (the worker is then killed without
 * waiting for its exit: a process stuck in the kernel may take long to go); failures are logged,
 * never thrown.
 */
export function runCleanupWorker(
  options: CleanupWorkerOptions,
  job: Extract<WorkerJob, { kind: "cleanup" }>,
): Promise<boolean> {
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
      resolve(false);
      return;
    }
    let heartbeat: unknown;
    let ended = false;
    let succeeded = false;
    const kill = (message: string, extra: Readonly<Record<string, unknown>> = {}) => {
      options.logger.warn(message, { ...fields, ...extra });
      child.kill("SIGKILL");
    };
    const finish = () => {
      if (ended) return;
      ended = true;
      if (heartbeat !== undefined) options.timers.clearTimeout(heartbeat);
      options.timers.clearTimeout(limit);
      resolve(succeeded);
    };
    const limit = options.timers.setTimeout(() => {
      if (ended) return;
      kill("The cleanup of interrupted jobs took too long; killing it and starting the waiting jobs", {
        timeLimitMs: options.timeLimitMs,
      });
      finish();
    }, options.timeLimitMs);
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
            synchronousFileCalls: options.synchronousFileCalls,
          });
          return;
        case "heartbeat":
          return;
        case "log":
          options.logger[message.level](message.message, { ...(message.fields ?? {}), ...fields });
          return;
        case "result":
          succeeded = message.status === "succeeded";
          if (!succeeded) {
            options.logger.warn("The cleanup of interrupted jobs did not finish", {
              ...fields,
              status: message.status,
              ...(message.error === undefined ? {} : { code: message.error.code }),
            });
          }
          return;
        case "nextRecordedSteps":
        case "progress":
        case "stepStarted":
        case "stepsDone":
        case "stepsIntended":
        case "question":
        case "storeRequest":
        case "download":
          kill("The cleanup worker sent a message a cleanup does not use");
      }
    });
    child.onExit(finish);
    arm();
  });
}
