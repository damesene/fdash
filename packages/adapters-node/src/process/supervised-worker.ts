import type {
  JobAnswer,
  ManagedProcess,
  WorkerEvent,
  WorkerExitReason,
  WorkerHandle,
  WorkerStartRequest,
} from "@fdash/application";
import {
  announcedWorkerProtocolVersion,
  incompatibleWorkerProtocolDetails,
  WORKER_PROTOCOL_VERSION,
  type WorkerJob,
  type WorkerRoot,
  type WorkerToSupervisor,
  WorkerToSupervisorSchema,
} from "@fdash/contracts";
import { type DomainError, domainError, err, type JobId, ok, type Result, type StepRef } from "@fdash/domain";
import {
  errorFromDto,
  progressFromDto,
  questionFromDto,
  stepFromDto,
  workerResultFromDto,
} from "../wire/job-event-dto.ts";
import { fromPathDto } from "../wire/path-dto.ts";
import { planToDto } from "../wire/plan-dto.ts";
import { AnnouncedPartials } from "./announced-partials.ts";
import { CompletedStepPager } from "./completed-step-pager.ts";
import { DownloadStream, downloadWorkerJob } from "./download-wire.ts";
import {
  planPluginFields,
  pluginOutputOf,
  pluginTaskWorkerJob,
  serveStoreRequest,
} from "./plugin-task-wire.ts";
import type { ForkWorkerPoolOptions } from "./worker-pool-options.ts";
import { WriteFileContentStreams } from "./write-file-wire.ts";

/**
 * One job's worker process under supervision (brief 7.1, 7.3, 7.4): validates every message,
 * enforces the heartbeat timeout and the cancel escalation, pages completed steps on request, and
 * removes the partial files of steps not reported done ({@link AnnouncedPartials}) when the worker
 * ends without finishing.
 */
export class SupervisedWorker implements WorkerHandle {
  readonly #options: ForkWorkerPoolOptions;
  readonly #child: ManagedProcess;
  readonly #request: WorkerStartRequest;
  readonly #roots: readonly WorkerRoot[];
  readonly #listener: (event: WorkerEvent) => void;
  readonly #exited: Promise<void>;
  #resolveExited: () => void = () => undefined;
  #heartbeat: unknown;
  #escalation: unknown;
  readonly #partials: AnnouncedPartials;
  #reason: WorkerExitReason | undefined;
  #result = false;
  #ready = false;
  /** Completed step refs not yet sent; the worker asks for them page by page (F-07). */
  readonly #completed: CompletedStepPager;
  #ended = false;
  /** The file stream of a download job (ADR-0033). */
  readonly #download: DownloadStream;
  /** The `writeFile` contents of a plan job, sent on streams after `start` (P-13). */
  #writeFiles: WriteFileContentStreams | undefined;

  constructor(
    options: ForkWorkerPoolOptions,
    child: ManagedProcess,
    request: WorkerStartRequest,
    roots: readonly WorkerRoot[],
    listener: (event: WorkerEvent) => void,
  ) {
    this.#options = options;
    this.#child = child;
    this.#request = request;
    this.#roots = roots;
    this.#listener = listener;
    this.#partials = new AnnouncedPartials(request.job);
    this.#completed = new CompletedStepPager(request.completedSteps);
    this.#download = new DownloadStream(child, options.timers, request.job.kind === "download");
    this.#exited = new Promise((resolve) => {
      this.#resolveExited = resolve;
    });
  }

  get #jobId(): JobId {
    return this.#request.job.id;
  }

  begin(): void {
    this.#child.onMessage((raw) => this.#onMessage(raw));
    this.#child.onExit((code, signal) => void this.#onExit(code, signal));
    this.#armHeartbeat();
  }

  cancel(reason: string): void {
    if (this.#ended) return;
    this.#child.send({ type: "cancel", reason });
    if (this.#escalation !== undefined) return;
    this.#escalation = this.#options.timers.setTimeout(() => {
      if (this.#ended) return;
      this.#reason ??= "killedAfterCancel";
      this.#child.kill("SIGTERM");
      this.#escalation = this.#options.timers.setTimeout(() => {
        if (!this.#ended) this.#child.kill("SIGKILL");
      }, this.#options.killGraceMs);
    }, this.#options.cancelGraceMs);
  }

  answer(answer: JobAnswer): void {
    if (this.#ended) return;
    this.#child.send(
      "choice" in answer
        ? { type: "choice", questionId: answer.questionId, choice: answer.choice }
        : {
            type: "answer",
            questionId: answer.questionId,
            resolution: answer.resolution,
            applyToAll: answer.applyToAll,
          },
    );
  }

  async kill(): Promise<void> {
    if (!this.#ended) this.#child.kill("SIGKILL");
    await this.#exited;
  }

  #onMessage(raw: unknown): void {
    if (this.#ended) return;
    const version = announcedWorkerProtocolVersion(raw, "ready");
    if (version !== undefined && version !== WORKER_PROTOCOL_VERSION) {
      this.#incompatible(version);
      return;
    }
    const parsed = WorkerToSupervisorSchema.safeParse(raw);
    if (!parsed.success) {
      this.#protocolError("The worker sent an invalid message");
      return;
    }
    this.#armHeartbeat();
    const handled = this.#handle(parsed.data);
    if (!handled.ok) this.#protocolError(handled.error.message);
  }

  #handle(message: WorkerToSupervisor): Result<void, DomainError> {
    switch (message.type) {
      case "ready":
        if (this.#ready) {
          return err(domainError("PROTOCOL_ERROR", "The worker announced itself twice"));
        }
        this.#ready = true;
        this.#child.send({
          type: "start",
          protocolVersion: WORKER_PROTOCOL_VERSION,
          job: this.#workerJob(),
          heartbeatIntervalMs: this.#options.heartbeatIntervalMs,
        });
        void this.#writeFiles?.send(this.#options.logger, this.#jobId);
        return ok();
      case "heartbeat":
        return ok();
      case "nextCompletedSteps":
        if (!this.#completed.more) {
          return err(
            domainError("PROTOCOL_ERROR", "The worker asked for completed steps it was not offered"),
          );
        }
        this.#child.send({ type: "completedSteps", ...this.#completed.nextPage() });
        return ok();
      case "progress": {
        const progress = progressFromDto(message.progress);
        if (!progress.ok) return progress;
        this.#listener({ type: "progress", progress: progress.value });
        return ok();
      }
      case "stepStarted": {
        const current = message.current === undefined ? undefined : fromPathDto(message.current);
        if (current !== undefined && !current.ok) return current;
        if (message.partial !== undefined) {
          const announced = this.#partials.announce(message.ref, message.partial);
          if (!announced.ok) return announced;
        }
        this.#listener({
          type: "stepStarted",
          ref: message.ref as StepRef,
          ...(current === undefined ? {} : { current: current.value }),
        });
        return ok();
      }
      case "stepsDone": {
        const steps = [];
        for (const dto of message.steps) {
          const step = stepFromDto(dto);
          if (!step.ok) return step;
          steps.push(step.value);
        }
        // A finished step leaves no partial file behind; steps not in this batch may still write.
        for (const step of steps) this.#partials.done(step.ref);
        this.#listener({ type: "stepsDone", steps });
        return ok();
      }
      case "question": {
        const question = questionFromDto(message.question);
        if (!question.ok) return question;
        this.#listener({ type: "question", question: question.value });
        return ok();
      }
      case "log":
        // The worker's fields never replace the server's own (a worker cannot forge `jobId`).
        this.#options.logger[message.level === "debug" ? "debug" : message.level](message.message, {
          ...(message.fields ?? {}),
          jobId: this.#jobId,
        });
        this.#listener({
          type: "log",
          entry: { ts: this.#options.timers.now(), level: message.level, message: message.message },
        });
        return ok();
      case "storeRequest":
        return serveStoreRequest(this.#request.job, message, this.#options.pluginTasks?.store, (reply) => {
          if (!this.#ended) this.#child.send(reply);
        });
      case "result": {
        this.#result = true;
        // The worker reports its result after every step ended and removed its own partial file.
        this.#partials.clear();
        const output =
          message.pluginOutput === undefined
            ? undefined
            : pluginOutputOf(this.#request.job, message.pluginOutput);
        if (output !== undefined && !output.ok) {
          this.#listener({ type: "result", status: "failed", error: output.error });
          return ok();
        }
        this.#listener({
          type: "result",
          status: message.status,
          ...(message.result === undefined ? {} : { result: workerResultFromDto(message.result) }),
          ...(message.error === undefined ? {} : { error: errorFromDto(message.error) }),
          ...(output === undefined ? {} : { pluginOutput: output.value }),
        });
        return ok();
      }
      case "download":
        return this.#download.announce(message.stream, this.#listener);
      case "partialFile":
      case "outputDone":
        return err(
          domainError("PROTOCOL_ERROR", "Plugin operation messages in a job without plugin operations"),
        );
    }
  }

  #workerJob(): WorkerJob {
    const { job } = this.#request;
    const task = pluginTaskWorkerJob(this.#request, this.#roots, this.#options.pluginTasks);
    if (task !== undefined) return task;
    const download = downloadWorkerJob(this.#request, this.#roots, this.#options.pluginTasks);
    if (download !== undefined) return download;
    const plan = job.plan;
    if (plan === undefined) throw new Error("start() refuses jobs without a plan");
    const first = this.#completed.nextPage();
    this.#writeFiles = new WriteFileContentStreams(plan, () => this.#child.openStream());
    return {
      kind: "plan",
      id: job.id,
      attempt: job.attempt,
      plan: planToDto(plan),
      writeFileStreams: [...this.#writeFiles.announced],
      roots: [...this.#roots],
      ...planPluginFields(this.#request, this.#options.pluginTasks),
      completedSteps: first.refs,
      ...(first.more ? { moreCompletedSteps: true } : {}),
      verifyCrossDeviceMoveWithChecksum: this.#options.verifyCrossDeviceMoveWithChecksum,
    };
  }

  #armHeartbeat(): void {
    if (this.#heartbeat !== undefined) this.#options.timers.clearTimeout(this.#heartbeat);
    this.#heartbeat = this.#options.timers.setTimeout(() => {
      if (this.#ended) return;
      this.#options.logger.warn("A worker stopped responding; killing it", { jobId: this.#jobId });
      this.#reason ??= "unresponsive";
      this.#child.kill("SIGKILL");
    }, this.#options.heartbeatTimeoutMs);
  }

  /**
   * A worker of another protocol version (G19): the job fails as incompatible instead of showing a
   * generic protocol error, and the worker is killed before it gets a job it cannot read.
   */
  #incompatible(version: unknown): void {
    const details = incompatibleWorkerProtocolDetails({ worker: version, server: WORKER_PROTOCOL_VERSION });
    this.#options.logger.error("The worker speaks another protocol version", {
      jobId: this.#jobId,
      ...details,
    });
    this.#result = true;
    this.#listener({
      type: "result",
      status: "failed",
      error: domainError("UNSUPPORTED", "Incompatible worker protocol", details),
    });
    this.#reason ??= "protocolError";
    this.#child.kill("SIGKILL");
  }

  #protocolError(message: string): void {
    this.#options.logger.error(message, { jobId: this.#jobId });
    this.#reason ??= "protocolError";
    this.#child.kill("SIGKILL");
  }

  async #onExit(exitCode: number | null, signal: string | null): Promise<void> {
    if (this.#ended) return;
    this.#ended = true;
    for (const timer of [this.#heartbeat, this.#escalation]) {
      if (timer !== undefined) this.#options.timers.clearTimeout(timer);
    }
    await this.#partials.removeAll(this.#options.roots, this.#options.logger);
    // A download's file is handed on before the job ends.
    await this.#download.settled();
    const reason: WorkerExitReason = this.#reason ?? (this.#result ? "completed" : "crashed");
    this.#listener({ type: "exited", reason, exitCode, signal });
    this.#resolveExited();
  }
}
