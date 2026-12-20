import type { JobDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import {
  dismissJobCard,
  INITIAL_JOB_CARD_STATE,
  JOB_CARD_HIDE_MS,
  type JobCardState,
  jobCards,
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

const ids = (cards: { readonly cards: readonly JobDto[] }) => cards.cards.map((card) => card.id);

/** Feeds the lists in order at the given times and returns the state. */
function track(...steps: readonly (readonly [readonly JobDto[], number])[]): JobCardState {
  return steps.reduce((state, [jobs, now]) => trackJobCards(state, jobs, now), INITIAL_JOB_CARD_STATE);
}

describe("job cards", () => {
  it("shows the active jobs of the first list, not those that had ended before the app loaded", () => {
    const jobs = [job("run", "running"), job("old", "succeeded"), job("bad", "failed")];
    const state = track([jobs, 0]);
    expect(ids(jobCards(state, jobs, 0, false))).toEqual(["run"]);
  });

  it("shows a card for a job that starts later, and hides it a while after it succeeded", () => {
    const started = [job("a", "running")];
    const done = [job("a", "succeeded")];
    const state = track([[], 0], [started, 100], [done, 1000]);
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

  it("keeps the card of a failed job until it is dismissed", () => {
    const failed = [job("f", "failed")];
    let state = track([[], 0], [[job("f", "running")], 1], [failed, 2]);
    expect(ids(jobCards(state, failed, 2 + 10 * JOB_CARD_HIDE_MS, false))).toEqual(["f"]);
    expect(nextJobCardChange(state, failed, 2)).toBeUndefined();
    state = dismissJobCard(state, "f");
    expect(ids(jobCards(state, failed, 3, false))).toEqual([]);
    expect(dismissJobCard(state, "f")).toBe(state);
    expect(dismissJobCard(state, "unknown")).toBe(state);
  });

  it("shows a dismissed interrupted job again when it is resumed", () => {
    let state = track([[], 0], [[job("i", "interrupted")], 1]);
    state = dismissJobCard(state, "i");
    const resumed = [job("i", "running")];
    state = trackJobCards(state, resumed, 2);
    expect(ids(jobCards(state, resumed, 2, false))).toEqual(["i"]);
  });

  it("never shows clipboard drafts and drops removed jobs", () => {
    const state = track([[], 0], [[job("draft", "draft"), job("a", "running")], 1], [[], 2]);
    expect(state.entries.size).toBe(0);
    const drafts = [job("draft", "draft")];
    expect(ids(jobCards(trackJobCards(INITIAL_JOB_CARD_STATE, [], 0), drafts, 0, false))).toEqual([]);
  });

  it("keeps the same state while nothing changes", () => {
    const jobs = [job("a", "running")];
    const state = track([[], 0], [jobs, 1]);
    expect(trackJobCards(state, jobs, 2)).toBe(state);
  });

  it(`collapses more than ${MAX_JOB_CARDS} cards into "+N more", active and newest first`, () => {
    const jobs = [
      job("j1", "running", { createdAt: 1 }),
      job("j2", "failed", { createdAt: 5 }),
      job("j3", "running", { createdAt: 3 }),
      job("j4", "running", { createdAt: 4 }),
      job("j5", "running", { createdAt: 2 }),
    ];
    const state = track([[], 0], [jobs, 1]);
    const cards = jobCards(state, jobs, 1, false);
    expect(ids(cards)).toEqual(["j4", "j3", "j5"]);
    expect(cards.more).toBe(2);
  });

  it("shows no card while the jobs panel is open", () => {
    const jobs = [job("a", "running")];
    const state = track([[], 0], [jobs, 1]);
    expect(jobCards(state, jobs, 1, true)).toEqual({ cards: [], more: 0 });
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
    expect(jobsSummary(jobs)).toEqual({ active: 3, percent: 40 });
  });

  it("has no percentage without known totals, and nothing active without active jobs", () => {
    expect(jobsSummary([job("q", "queued")])).toEqual({ active: 1 });
    expect(jobsSummary([job("d", "succeeded")])).toEqual({ active: 0 });
  });
});
