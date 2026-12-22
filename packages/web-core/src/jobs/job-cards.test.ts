import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import {
  dismissJobCard,
  endedAt,
  INITIAL_JOB_CARD_STATE,
  type JobCardState,
  jobCards,
  jobsSummary,
  MAX_JOB_CARDS,
  trackJobCards,
} from "./job-cards.ts";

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
    expect(ids(jobCards(state, jobs, false))).toEqual([]);
  });

  it("shows no card for a job that ends well (its chip says so), but notes when it ended", () => {
    const started = [job("a", "running"), job("c", "running")];
    const ended = [job("a", "succeeded"), job("c", "cancelled")];
    const state = track([[], 0], [started, 100], [ended, 1000]);
    expect(ids(jobCards(state, ended, false))).toEqual([]);
    expect(endedAt(state, "a")).toBe(1000);
    expect(endedAt(state, "c")).toBe(1000);
    expect(endedAt(trackJobCards(state, started, 1100), "a")).toBeUndefined();
  });

  it("notes a job that appears already done (it finished before its first event)", () => {
    const state = track([[], 0], [[job("quick", "succeeded")], 500]);
    expect(endedAt(state, "quick")).toBe(500);
    expect(endedAt(track([[job("old", "succeeded")], 0]), "old")).toBeUndefined();
  });

  it("keeps the card of a failed job until it is dismissed or retried", () => {
    const failed = [job("f", "failed")];
    let state = track([[], 0], [[job("f", "running")], 1], [failed, 2]);
    expect(ids(jobCards(state, failed, false))).toEqual(["f"]);
    const retried = [job("f", "failed", { retriedAs: "g" })];
    expect(ids(jobCards(trackJobCards(state, retried, 3), retried, false))).toEqual([]);
    state = dismissJobCard(state, "f");
    expect(ids(jobCards(state, failed, false))).toEqual([]);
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
    expect(ids(jobCards(state, ended, false))).toEqual(["r", "p"]);
  });

  it("drops the card of a job that runs again (resumed) until it ends again", () => {
    let state = track([[], 0], [[job("i", "running")], 1], [[job("i", "interrupted")], 2]);
    expect(ids(jobCards(state, [job("i", "interrupted")], false))).toEqual(["i"]);
    state = dismissJobCard(state, "i");
    const resumed = [job("i", "running")];
    state = trackJobCards(state, resumed, 3);
    expect(ids(jobCards(state, resumed, false))).toEqual([]);
    const failed = [job("i", "failed")];
    state = trackJobCards(state, failed, 4);
    expect(ids(jobCards(state, failed, false))).toEqual(["i"]);
  });

  it("gives a pasted cut draft's job a card when it ends, and drops removed jobs", () => {
    const state = track([[], 0], [[draft("cut", 1)], 1], [[job("cut", "failed")], 2]);
    expect(ids(jobCards(state, [job("cut", "failed")], false))).toEqual(["cut"]);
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
    const cards = jobCards(state, failed, false);
    expect(ids(cards)).toEqual(["j5", "j4", "j3"]);
    expect(cards.more).toBe(2);
  });

  it("shows no card while the jobs panel is open", () => {
    const failed = [job("a", "failed")];
    const state = track([[], 0], [[job("a", "running")], 1], [failed, 2]);
    expect(jobCards(state, failed, true)).toEqual({ cards: [], more: 0 });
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
