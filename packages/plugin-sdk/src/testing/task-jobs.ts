import type { FrameJob, ScreenCall } from "@fdash-app/contracts";
import type { PluginHarness } from "./harness.ts";
import type { Said } from "./test-session.ts";

/** The tasks that a screen under test starts: with a harness they run in it, else the test says how they go. */
export class TaskJobs {
  readonly #harness: PluginHarness | undefined;
  readonly #news: FrameJob[] = [];
  readonly #running = new Map<string, Promise<void>>();
  #count = 0;

  constructor(harness: PluginHarness | undefined) {
    this.#harness = harness;
  }

  /** What fdash answers to a call by itself. */
  answer(call: ScreenCall): unknown {
    switch (call.name) {
      case "startTask":
        return { jobId: this.#start(call) };
      case "chooseFiles":
        return { files: [] };
      case "cancelTask":
        this.#harness?.cancel();
        return {};
      case "followTask":
        throw new Error("fdash does not know this task any more");
      case "close":
      case "openSettings":
      case "saveState":
      case "showFile":
        return {};
    }
  }

  /** The news of jobs that the screen has not heard yet. */
  take(): readonly Said[] {
    return this.#news.splice(0).map((job) => ({ type: "job" as const, job }));
  }

  /** Waits until a running task ended; `false` when none runs. */
  async next(): Promise<boolean> {
    if (this.#running.size === 0) return false;
    await Promise.race(this.#running.values());
    return true;
  }

  #start({ taskId, input }: Extract<ScreenCall, { name: "startTask" }>): string {
    this.#count += 1;
    const jobId = `job-${this.#count}`;
    const harness = this.#harness;
    if (harness === undefined) return jobId;
    const tell = (status: FrameJob["status"], error?: string) =>
      void this.#news.push({
        jobId,
        kind: "task",
        taskId,
        status,
        progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
        ...(error === undefined ? {} : { error: { code: "PLUGIN_ERROR", message: error } }),
      });
    tell("running");
    const ended = harness.task(taskId, input as Parameters<PluginHarness["task"]>[1]).then(
      () => tell("succeeded"),
      (error: unknown) => tell("failed", error instanceof Error ? error.message : String(error)),
    );
    this.#running.set(
      jobId,
      ended.finally(() => this.#running.delete(jobId)),
    );
    return jobId;
  }
}
