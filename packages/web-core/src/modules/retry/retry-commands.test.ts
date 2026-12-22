import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { CommandRegistry } from "../../commands/command-registry.ts";
import { jobTile } from "../../jobs/job-tiles.ts";
import { jobsBarItems } from "../../jobs/jobs-bar.ts";
import { type RetryContext, retryCommands } from "./retry-commands.ts";
import { RETRY_MODULE } from "./retry-module.ts";

function job(id: string, status: JobDto["status"], extra: Partial<JobDto> = {}): JobDto {
  return {
    id,
    kind: "plan",
    status,
    label: { kind: "text", text: `Job ${id}` },
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    createdAt: 1,
    attempt: 1,
    ...extra,
  };
}

const JOBS = [
  job("i", "interrupted"),
  job("n", "interrupted", { notResumable: { reason: "plugin removed" } }),
  job("f", "failed"),
  job("again", "failed", { retriedAs: "f2" }),
  job("task", "failed", { kind: "pluginTask" }),
  job("d", "succeeded"),
];

function setup() {
  const calls: string[] = [];
  const registry = new CommandRegistry<RetryContext>();
  const controls = {
    jobs: () => JOBS,
    retry: (target: JobDto) =>
      void calls.push(`${target.status === "interrupted" ? "resume" : "retry"} ${target.id}`),
  };
  for (const command of retryCommands(controls)) registry.register(command);
  const context = (targetJobId?: string) =>
    ({ ...(targetJobId === undefined ? {} : { targetJobId }) }) as RetryContext;
  return { registry, calls, context };
}

describe("Retry", () => {
  it("applies to an interrupted job that can resume and a failed plan not retried yet", async () => {
    const { registry, calls, context } = setup();
    const enabled = JOBS.filter((known) => registry.isEnabled("job.retry", context(known.id))).map(
      (known) => known.id,
    );
    expect(enabled).toEqual(["i", "f"]);
    // From the keyboard there is no target job.
    expect(registry.isEnabled("job.retry", context())).toBe(false);
    await registry.execute("job.retry", context("i"));
    await registry.execute("job.retry", context("f"));
    expect(calls).toEqual(["resume i", "retry f"]);
  });

  it("is the danger glyph at the start of the failed tiles it applies to, and a card button", () => {
    const actions = RETRY_MODULE.jobActions ?? [];
    expect(actions).toMatchObject([
      { commandId: "job.retry", card: true, lead: { icon: "retry", tone: "danger" } },
    ]);
    expect(JOBS.map((known) => jobTile(known, actions).leadCommandId)).toEqual([
      "job.retry",
      undefined,
      "job.retry",
      undefined,
      undefined,
      undefined,
    ]);
    // The registry switches it on: the jobs bar's failed chips lead with it.
    expect(jobsBarItems([job("f", "failed")])[0]?.leadCommandId).toBe("job.retry");
    // A tile whose start the core fills keeps it.
    const asking = job("w", "waitingInput", {
      question: {
        questionId: "q",
        kind: "conflict",
        source: { rootId: "w", segments: ["a"] },
        target: { rootId: "w", segments: ["b"] },
      },
    });
    expect(
      jobTile(asking, [
        {
          ...(actions[0] ?? { commandId: "x", textKey: "x", labelKey: "x" }),
          lead: { applies: () => true, icon: "retry", tone: "danger" },
        },
      ]).leadCommandId,
    ).toBe("job.answer");
  });
});
