import type { FrameJob } from "@fdash-app/contracts";
import type { UiCalls } from "./ui-calls.ts";

/** A task the screen started. Its properties always say how it is now. */
export interface ScreenTask {
  readonly jobId: string;
  readonly title: string;
  /** `unknown`: fdash does not know it any more (`followTask`), so it has ended, and nobody can say how. */
  readonly status: FrameJob["status"] | "unknown";
  readonly isRunning: boolean;
  readonly progress: FrameJob["progress"];
  /** Why it gave nothing: it failed or was cancelled. */
  readonly error: string | undefined;
  /** Ends when the task ended well; rejects with the reason when it did not. */
  readonly done: Promise<void>;
  cancel(): Promise<void>;
}

const RUNNING: ReadonlySet<string> = new Set(["draft", "queued", "running", "waitingInput", "cancelling"]);
const NOT_KNOWN: Pick<FrameJob, "status" | "progress"> = {
  status: "queued",
  progress: { phase: "scanning", bytesDone: 0, itemsDone: 0 },
};

/** The jobs of the plugin as the user interface told of them, and the tasks the screen follows. */
export class ScreenTasks {
  readonly #calls: UiCalls;
  readonly #jobs = new Map<string, FrameJob>();
  /** Those that fdash does not know any more. */
  readonly #unknown = new Set<string>();
  readonly #waiting = new Map<string, (() => void)[]>();
  readonly #listeners: ((job: FrameJob) => void)[] = [];

  constructor(calls: UiCalls) {
    this.#calls = calls;
  }

  async start(taskId: string, input: unknown, title = taskId): Promise<ScreenTask> {
    const { jobId } = (await this.#calls.call({ name: "startTask", taskId, input, title })) as {
      readonly jobId: string;
    };
    return this.follow(jobId, title);
  }

  /** Asks for a job of an earlier opening. One that fdash does not know any more has ended, nobody can say how. */
  followAgain(jobId: string, title: string): ScreenTask {
    if (!this.#jobs.has(jobId))
      this.#calls.call({ name: "followTask", jobId }).then(
        (job) => {
          if (!this.#jobs.has(jobId)) this.heard(job as FrameJob);
        },
        () => {
          this.#unknown.add(jobId);
          this.#wake(jobId);
        },
      );
    return this.follow(jobId, title);
  }

  follow(jobId: string, title: string): ScreenTask {
    const now = () => this.#jobs.get(jobId) ?? NOT_KNOWN;
    const isUnknown = () => this.#unknown.has(jobId);
    const isRunning = () => !isUnknown() && RUNNING.has(now().status);
    const errorOf = () => {
      if (this.#unknown.has(jobId)) return "fdash does not know this task any more";
      const { status, error } = this.#jobs.get(jobId) ?? { ...NOT_KNOWN, error: undefined };
      if (RUNNING.has(status) || status === "succeeded") return undefined;
      return error?.message ?? (status === "failed" ? "It failed" : "It was cancelled");
    };
    const done = new Promise<void>((resolve, reject) => {
      const look = () => {
        if (isRunning()) {
          this.#waiting.set(jobId, [...(this.#waiting.get(jobId) ?? []), look]);
          return;
        }
        const error = errorOf();
        if (error === undefined) resolve();
        else reject(new Error(error));
      };
      look();
    });
    // Nobody has to wait for it: `ui.progress` says the same.
    done.catch(() => undefined);
    return {
      jobId,
      title,
      done,
      get status() {
        return isUnknown() ? "unknown" : now().status;
      },
      get isRunning() {
        return isRunning();
      },
      get progress() {
        return now().progress;
      },
      get error() {
        return errorOf();
      },
      cancel: async () => {
        await this.#calls.call({ name: "cancelTask", jobId });
      },
    };
  }

  #wake(jobId: string): void {
    const waiting = this.#waiting.get(jobId) ?? [];
    this.#waiting.delete(jobId);
    for (const look of waiting) look();
  }

  heard(job: FrameJob): void {
    this.#jobs.set(job.jobId, job);
    this.#wake(job.jobId);
    for (const listener of this.#listeners) listener(job);
  }

  /** The jobs known so far first, then each change. */
  listen(listener: (job: FrameJob) => void): void {
    this.#listeners.push(listener);
    for (const job of this.#jobs.values()) listener(job);
  }
}
