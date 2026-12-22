import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { INITIAL_JOB_CARD_STATE, type JobCardState, trackJobCards } from "./job-cards.ts";
import { JOB_CHIP_LINGER_MS, lingeringJobs, nextLingerChange } from "./job-linger.ts";
import { jobsBarItems } from "./jobs-bar.ts";

function job(id: string, status: JobDto["status"], createdAt = 1): JobDto {
  return {
    id,
    kind: "plan",
    status,
    label: { kind: "text", text: `Job ${id}` },
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    createdAt,
    attempt: 1,
  };
}

function track(...steps: readonly (readonly [readonly JobDto[], number])[]): JobCardState {
  return steps.reduce((state, [jobs, now]) => trackJobCards(state, jobs, now), INITIAL_JOB_CARD_STATE);
}

describe("a finished job's chip lingers", () => {
  it("is 3 seconds", () => {
    expect(JOB_CHIP_LINGER_MS).toBe(3000);
  });

  it("keeps a done or cancelled chip for the linger time after the job ended, then lets it go", () => {
    const running = [job("a", "running", 2), job("c", "running", 1)];
    const ended = [job("a", "succeeded", 2), job("c", "cancelled", 1)];
    const state = track([[], 0], [running, 100], [ended, 1000]);
    expect([...lingeringJobs(state, ended, 1000)]).toEqual(["a", "c"]);
    expect(nextLingerChange(state, ended, 1000)).toBe(JOB_CHIP_LINGER_MS);
    expect(nextLingerChange(state, ended, 3500)).toBe(500);
    const chips = jobsBarItems(ended, lingeringJobs(state, ended, 3999));
    expect(
      chips.map(({ jobId, kind, fraction, endCommandId }) => ({ jobId, kind, fraction, endCommandId })),
    ).toEqual([
      { jobId: "a", kind: "done", fraction: 1, endCommandId: "job.remove" },
      { jobId: "c", kind: "cancelled", fraction: undefined, endCommandId: "job.remove" },
    ]);
    expect(lingeringJobs(state, ended, 1000 + JOB_CHIP_LINGER_MS).size).toBe(0);
    expect(jobsBarItems(ended, lingeringJobs(state, ended, 4000))).toEqual([]);
    expect(nextLingerChange(state, ended, 4000)).toBeUndefined();
  });

  it("never lingers a failed job (it stays until removed or retried) nor one that ended before the app loaded", () => {
    const state = track(
      [[job("old", "succeeded")], 0],
      [[job("old", "succeeded"), job("f", "running")], 1],
      [[job("old", "succeeded"), job("f", "failed")], 2],
    );
    const jobs = [job("old", "succeeded"), job("f", "failed")];
    expect(lingeringJobs(state, jobs, 2).size).toBe(0);
    expect(nextLingerChange(state, jobs, 2)).toBeUndefined();
    expect(
      jobsBarItems(jobs, lingeringJobs(state, jobs, 2 + 10 * JOB_CHIP_LINGER_MS)).map((item) => item.jobId),
    ).toEqual(["f"]);
  });
});
