import type {
  JobAnswer,
  ManagedProcess,
  WorkerEvent,
  WorkerExitReason,
  WorkerHandle,
  WorkerStartRequest,
} from "@fdash-app/application";
import {
  announcedWorkerProtocolVersion,
  incompatibleWorkerProtocolDetails,
  WORKER_PROTOCOL_VERSION,
  type WorkerJob,
  type WorkerRoot,
  type WorkerToSupervisor,
  WorkerToSupervisorSchema,
} from "@fdash-app/contracts";
import { planToDto, progressFromDto, questionFromDto } from "@fdash-app/core-api/wire";
import { type DomainError, domainError, err, type JobId, ok, type Result } from "@fdash-app/domain";
import { AnnouncedPartials } from "./announced-partials.ts";
import { DownloadStream, downloadWorkerJob } from "./download-wire.ts";
import { planPluginFields, pluginTaskWorkerJob, serveStoreRequest } from "./plugin-task-wire.ts";
import { RecordedStepPager } from "./recorded-step-pager.ts";
import { finishedSteps, intendedSteps, resultEvent, stepStartedEvent } from "./worker-message-events.ts";
import type { ForkWorkerPoolOptions } from "./worker-pool-options.ts";
import { WorkerStop } from "./worker-stop.ts";
import { WriteFileContentStreams } from "./write-file-wire.ts";

/**
 * One job's worker process under supervision (brief 7.1, 7.3, 7.4): validates every message,
 * enforces the heartbeat timeout and the cancel escalation, pages recorded steps on request, and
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
  readonly #stop: WorkerStop;
  readonly #partials: AnnouncedPartials;
  #reason: WorkerExitReason | undefined;
  #result = false;
  #ready = false;
  /** Recorded steps not yet sent; the worker asks for them page by page (F-07). */
  readonly #completed: RecordedStepPager;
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
    this.#completed = new RecordedStepPager(request.recordedSteps);
    this.#download = new DownloadStream(child, options.timers, request.job.kind === "download");
    this.#stop = new WorkerStop(options, child, () => {
      this.#reason ??= "killedAfterCancel";
    });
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
    if (!this.#ended) this.#stop.cancel(reason);
  }

  stop(): Promise<boolean> {
    const left = this.#ended ? [] : [this.#stop.restart()];
    return Promise.race([this.#exited.then(() => true), ...left]);
  }

  intentsRecorded(batch: number): void {
    if (!this.#ended) this.#child.send({ type: "intentsRecorded", batch });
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
        void this.#start();
        return ok();
      case "heartbeat":
        return ok();
      case "nextRecordedSteps":
        if (!this.#completed.more) {
          return err(domainError("PROTOCOL_ERROR", "The worker asked for recorded steps it was not offered"));
        }
        void this.#sendRecordedSteps();
        return ok();
      case "progress": {
        const progress = progressFromDto(message.progress);
        if (!progress.ok) return progress;
        this.#listener({ type: "progress", progress: progress.value });
        return ok();
      }
      case "stepStarted": {
        const event = stepStartedEvent(message);
        if (!event.ok) return event;
        if (message.partial !== undefined) {
          const announced = this.#partials.announce(message.ref, message.partial);
          if (!announced.ok) return announced;
        }
        this.#listener(event.value);
        return ok();
      }
      case "stepsDone": {
        const steps = finishedSteps(message);
        if (!steps.ok) return steps;
        // A finished step leaves no partial file behind; steps not in this batch may still write.
        for (const step of steps.value) this.#partials.done(step.ref);
        this.#listener({ type: "stepsDone", steps: steps.value });
        return ok();
      }
      case "stepsIntended": {
        const event = intendedSteps(message);
        if (!event.ok) return event;
        this.#listener(event.value);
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
      case "result":
        this.#result = true;
        // The worker reports its result after every step ended and removed its own partial file.
        this.#partials.clear();
        this.#listener(resultEvent(this.#request.job, message));
        return ok();
      case "download":
        return this.#download.announce(message.stream, this.#listener);
    }
  }

  /** Sends `start` once the first page of recorded steps is read (F-07). */
  async #start(): Promise<void> {
    const job = await this.#workerJob();
    if (this.#ended) return;
    if (!job.ok) {
      this.#failJob(job.error);
      return;
    }
    this.#child.send({
      type: "start",
      protocolVersion: WORKER_PROTOCOL_VERSION,
      job: job.value,
      heartbeatIntervalMs: this.#options.heartbeatIntervalMs,
      synchronousFileCalls: this.#options.synchronousFileCalls,
    });
    void this.#writeFiles?.send(this.#options.logger, this.#jobId);
  }

  async #sendRecordedSteps(): Promise<void> {
    const page = await this.#completed.nextPage();
    if (this.#ended) return;
    if (!page.ok) {
      this.#failJob(page.error);
      return;
    }
    this.#child.send({ type: "recordedSteps", ...page.value });
  }

  /**
   * The job cannot go on for a reason of the server (its recorded steps cannot be read): it fails
   * with that error and the worker is killed.
   */
  #failJob(error: DomainError): void {
    this.#options.logger.error("The worker's job cannot continue", { jobId: this.#jobId, code: error.code });
    this.#result = true;
    this.#listener({ type: "result", status: "failed", error });
    this.#child.kill("SIGKILL");
  }

  async #workerJob(): Promise<Result<WorkerJob, DomainError>> {
    const { job } = this.#request;
    const task = pluginTaskWorkerJob(this.#request, this.#roots, this.#options.pluginTasks);
    if (task !== undefined) return ok(task);
    const download = downloadWorkerJob(this.#request, this.#roots, this.#options.pluginTasks);
    if (download !== undefined) return ok(download);
    const plan = job.plan;
    if (plan === undefined) throw new Error("start() refuses jobs without a plan");
    const page = await this.#completed.nextPage();
    if (!page.ok) return page;
    const first = page.value;
    this.#writeFiles = new WriteFileContentStreams(plan, () => this.#child.openStream());
    return ok({
      kind: "plan",
      id: job.id,
      attempt: job.attempt,
      plan: planToDto(plan),
      writeFileStreams: [...this.#writeFiles.announced],
      roots: [...this.#roots],
      ...planPluginFields(this.#request, this.#options.pluginTasks),
      recordedSteps: first.steps,
      ...(first.more ? { moreRecordedSteps: true } : {}),
      verifyCrossDeviceMoveWithChecksum: this.#options.verifyCrossDeviceMoveWithChecksum,
    });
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
    if (this.#heartbeat !== undefined) this.#options.timers.clearTimeout(this.#heartbeat);
    this.#stop.end();
    const { roots, logger, timers } = this.#options;
    const leftFiles = await this.#partials.removeAll(roots, logger, timers);
    // A download's file is handed on before the job ends.
    await this.#download.settled();
    // The end is told after the last messages, and the time for the next one can run out meanwhile:
    // the signal then came too late for a worker that had ended by itself.
    const endedBefore = this.#reason === "unresponsive" && exitCode !== null;
    const killed = endedBefore ? undefined : this.#reason;
    const reason: WorkerExitReason = killed ?? (this.#result ? "completed" : "crashed");
    this.#listener({
      type: "exited",
      reason,
      exitCode,
      signal,
      ...(leftFiles.length === 0 ? {} : { leftFiles }),
    });
    this.#resolveExited();
  }
}
