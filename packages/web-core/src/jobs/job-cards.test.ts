import type { JobDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import {
  dismissJobCard,
  INITIAL_JOB_CARD_STATE,
  JOB_CARD_HIDE_MS,
  type JobCardState,
  jobCards,
  jobsPanelList,
  jobsSummary,
  MAX_JOB_CARDS,
  nextJobCardChange,
  trackJobCards,
} from "./job-cards.ts";

function job(id: string, status: JobDto["status"], extra: Partial<JobDto> = {}): JobDto {
  return {
    id,
    kind: "plan",
    status,
    label: `Job ${id}`,
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    createdAt: 1,
    attempt: 1,
    ...extra,
  };
}

/** A clipboard draft (a job that waits to be pasted). */
function draft(id: string, createdAt: number): JobDto {
  return job(id, "draft", {
    createdAt,
    draft: { kind: "transfer", mode: "copy", sources: [{ rootId: "work", segments: [id] }] },
  });
}

const ids = (cards: { readonly cards: readonly JobDto[] }) => cards.cards.map((card) => card.id);

/** Feeds the lists in order at the given times and returns the state. */
function track(...steps: readonly (readonly [readonly JobDto[], number])[]): JobCardState {
  return steps.reduce((state, [jobs, now]) => trackJobCards(state, jobs, now), INITIAL_JOB_CARD_STATE);
}

describe("job cards (outcomes only)", () => {
  it("shows no card for a job that is pending, nor for one that had ended before the app loaded", () => {
    const jobs = [
      job("run", "running"),
      job("q", "queued"),
      job("w", "waitingInput"),
      draft("d", 1),
      job("old", "succeeded"),
      job("bad", "failed"),
    ];
    const state = track([jobs, 0], [jobs, 1]);
    expect(ids(jobCards(state, jobs, 1, false))).toEqual([]);
  });

  it("shows Done when a job finishes and hides it a while later", () => {
    const started = [job("a", "running")];
    const done = [job("a", "succeeded")];
    const state = track([[], 0], [started, 100], [done, 1000]);
    expect(ids(jobCards(state, started, 100, false))).toEqual([]);
    expect(ids(jobCards(state, done, 1000, false))).toEqual(["a"]);
    expect(nextJobCardChange(state, done, 1000)).toBe(JOB_CARD_HIDE_MS);
    expect(ids(jobCards(state, done, 1000 + JOB_CARD_HIDE_MS - 1, false))).toEqual(["a"]);
    expect(ids(jobCards(state, done, 1000 + JOB_CARD_HIDE_MS, false))).toEqual([]);
    expect(nextJobCardChange(state, done, 1000 + JOB_CARD_HIDE_MS)).toBeUndefined();
  });

  it("shows a job that appears already done (it finished before its first event), then hides it", () => {
    const done = [job("quick", "succeeded")];
    const state = track([[], 0], [done, 500]);
    expect(ids(jobCards(state, done, 500, false))).toEqual(["quick"]);
    expect(ids(jobCards(state, done, 500 + JOB_CARD_HIDE_MS, false))).toEqual([]);
  });

  it("keeps the card of a failed job until it is dismissed or retried", () => {
    const failed = [job("f", "failed")];
    let state = track([[], 0], [[job("f", "running")], 1], [failed, 2]);
    expect(ids(jobCards(state, failed, 2 + 10 * JOB_CARD_HIDE_MS, false))).toEqual(["f"]);
    expect(nextJobCardChange(state, failed, 2)).toBeUndefined();
    const retried = [job("f", "failed", { retriedAs: "g" })];
    expect(ids(jobCards(trackJobCards(state, retried, 3), retried, 3, false))).toEqual([]);
    state = dismissJobCard(state, "f");
    expect(ids(jobCards(state, failed, 3, false))).toEqual([]);
    expect(dismissJobCard(state, "f")).toBe(state);
    expect(dismissJobCard(state, "unknown")).toBe(state);
  });

  it("keeps a plugin task's report or proposed plan until dismissed", () => {
    const task = { kind: "pluginTask" as const, task: { pluginId: "p", taskName: "t", pluginVersion: "1" } };
    const ended = [
      job("r", "succeeded", { ...task, result: { report: { rows: 2 } } }),
      job("p", "succeeded", { ...task, createdAt: 0, result: { planId: "plan-1" } }),
    ];
    const state = track([[], 0], [[job("r", "running", task), job("p", "running", task)], 1], [ended, 2]);
    expect(ids(jobCards(state, ended, 2 + 10 * JOB_CARD_HIDE_MS, false))).toEqual(["r", "p"]);
    expect(nextJobCardChange(state, ended, 2)).toBeUndefined();
  });

  it("drops the card of a job that runs again (resumed) until it ends again", () => {
    let state = track([[], 0], [[job("i", "running")], 1], [[job("i", "interrupted")], 2]);
    expect(ids(jobCards(state, [job("i", "interrupted")], 2, false))).toEqual(["i"]);
    state = dismissJobCard(state, "i");
    const resumed = [job("i", "running")];
    state = trackJobCards(state, resumed, 3);
    expect(ids(jobCards(state, resumed, 3, false))).toEqual([]);
    const done = [job("i", "succeeded")];
    state = trackJobCards(state, done, 4);
    expect(ids(jobCards(state, done, 4, false))).toEqual(["i"]);
  });

  it("gives a pasted cut draft's job a card when it ends, and drops removed jobs", () => {
    const state = track([[], 0], [[draft("cut", 1)], 1], [[job("cut", "succeeded")], 2]);
    expect(ids(jobCards(state, [job("cut", "succeeded")], 2, false))).toEqual(["cut"]);
    expect(trackJobCards(state, [], 3).entries.size).toBe(0);
  });

  it("keeps the same state while nothing changes", () => {
    const jobs = [job("a", "running")];
    const state = track([[], 0], [jobs, 1]);
    expect(trackJobCards(state, jobs, 2)).toBe(state);
  });

  it(`collapses more than ${MAX_JOB_CARDS} cards into "+N more", newest first`, () => {
    const running = [1, 2, 3, 4, 5].map((n) => job(`j${n}`, "running", { createdAt: n }));
    const failed = running.map((one) => ({ ...one, status: "failed" as const }));
    const state = track([[], 0], [running, 1], [failed, 2]);
    const cards = jobCards(state, failed, 2, false);
    expect(ids(cards)).toEqual(["j5", "j4", "j3"]);
    expect(cards.more).toBe(2);
  });

  it("shows no card while the jobs panel is open", () => {
    const done = [job("a", "succeeded")];
    const state = track([[], 0], [[job("a", "running")], 1], [done, 2]);
    expect(jobCards(state, done, 2, true)).toEqual({ cards: [], more: 0 });
  });
});

describe("the jobs list", () => {
  it("lists the drafts waiting to be pasted at the top, newest first, then the other jobs", () => {
    const jobs = [job("a", "running"), draft("d1", 1), job("b", "succeeded"), draft("d2", 2)];
    const list = jobsPanelList(jobs);
    expect(list.drafts.map((shown) => shown.jobId)).toEqual(["d2", "d1"]);
    expect(list.jobs.map((shown) => shown.id)).toEqual(["a", "b"]);
  });
});

describe("the jobs summary", () => {
  it("counts active jobs and averages the progress of those with known totals", () => {
    const jobs = [
      job("a", "running", { progress: { phase: "working", bytesDone: 30, bytesTotal: 100, itemsDone: 0 } }),
      job("b", "running", { progress: { phase: "working", bytesDone: 0, itemsDone: 1, itemsTotal: 2 } }),
      job("c", "queued"),
      job("d", "succeeded"),
    ];
    expect(jobsSummary(jobs)).toEqual({ active: 3, queued: 1, waiting: 0, failed: 0, percent: 40 });
  });

  it("has no percentage without known totals, and nothing active without active jobs", () => {
    expect(jobsSummary([job("q", "queued")])).toEqual({ active: 1, queued: 1, waiting: 0, failed: 0 });
    expect(jobsSummary([job("d", "succeeded")])).toEqual({ active: 0, queued: 0, waiting: 0, failed: 0 });
  });

  it("counts drafts waiting to be pasted apart from the active jobs", () => {
    expect(jobsSummary([draft("d1", 1), draft("d2", 2), job("q", "queued")])).toEqual({
      active: 1,
      queued: 1,
      waiting: 2,
      failed: 0,
    });
  });

  it("counts failed and interrupted jobs still listed, but not jobs that ended well", () => {
    const jobs = [
      job("f", "failed"),
      job("i", "interrupted"),
      job("c", "cancelled"),
      job("s", "succeeded"),
      job("r", "running"),
    ];
    expect(jobsSummary(jobs)).toEqual({ active: 1, queued: 0, waiting: 0, failed: 2 });
  });
});
