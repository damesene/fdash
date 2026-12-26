// @vitest-environment happy-dom
import type { JobDto } from "@fdash-app/contracts";
import { JOB_CHIP_LINGER_MS, jobsSummary } from "@fdash-app/web-core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useJobCorner } from "./use-job-corner.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const job = (status: JobDto["status"], id = "a"): JobDto => ({
  id,
  kind: "plan",
  status,
  label: { kind: "text", text: "Job a" },
  progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
  createdAt: 1,
  attempt: 1,
});

describe("useJobCorner (M4-11: the clock is injected)", () => {
  it("lets a done job's chip leave when the injected clock says so, not the wall clock, with no card", () => {
    let time = 1000;
    const { result, rerender } = renderHook(
      ({ jobs }: { jobs: readonly JobDto[] }) => useJobCorner(jobs, true, () => time),
      { initialProps: { jobs: [] as readonly JobDto[] } },
    );
    time = 1100;
    rerender({ jobs: [job("running")] });
    time = 2000;
    rerender({ jobs: [job("succeeded")] });
    expect([...result.current.lingering]).toEqual(["a"]);
    expect(result.current.cards.cards).toEqual([]);

    // The wall clock runs past the linger time; the app's clock is 1 ms short of it.
    time = 2000 + JOB_CHIP_LINGER_MS - 1;
    act(() => {
      vi.advanceTimersByTime(JOB_CHIP_LINGER_MS);
    });
    expect([...result.current.lingering]).toEqual(["a"]);

    time = 2000 + JOB_CHIP_LINGER_MS;
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.lingering.size).toBe(0);
  });

  it("lets every chip leave when jobs end at even intervals (each wait as long as the one before)", () => {
    vi.setSystemTime(0);
    const { result, rerender } = renderHook(
      ({ jobs }: { jobs: readonly JobDto[] }) => useJobCorner(jobs, true, Date.now),
      { initialProps: { jobs: [] as readonly JobDto[] } },
    );
    const jobs: JobDto[] = [];
    for (const id of ["a", "b", "c", "d"]) {
      jobs.push(job("succeeded", id));
      rerender({ jobs: [...jobs] });
      act(() => {
        vi.advanceTimersByTime(500);
      });
    }
    expect([...result.current.lingering]).toEqual(["a", "b", "c", "d"]);

    // "a" ended at 0, "b" at 500 and so on: from 3000 on, one chip leaves every 500 ms.
    act(() => {
      vi.advanceTimersByTime(JOB_CHIP_LINGER_MS - 2000);
    });
    for (const left of [["b", "c", "d"], ["c", "d"], ["d"], []]) {
      expect([...result.current.lingering]).toEqual(left);
      act(() => {
        vi.advanceTimersByTime(500);
      });
    }
  });

  it("looks again when the timer fires before the injected clock has moved", () => {
    let time = 1000;
    const { result, rerender } = renderHook(
      ({ jobs }: { jobs: readonly JobDto[] }) => useJobCorner(jobs, true, () => time),
      { initialProps: { jobs: [] as readonly JobDto[] } },
    );
    rerender({ jobs: [job("succeeded")] });
    act(() => {
      vi.advanceTimersByTime(JOB_CHIP_LINGER_MS);
    });
    expect([...result.current.lingering]).toEqual(["a"]);

    time = 1000 + JOB_CHIP_LINGER_MS;
    act(() => {
      vi.advanceTimersByTime(JOB_CHIP_LINGER_MS);
    });
    expect(result.current.lingering.size).toBe(0);
  });

  it("keeps a failed job's card", () => {
    let time = 1000;
    const { result, rerender } = renderHook(
      ({ jobs }: { jobs: readonly JobDto[] }) => useJobCorner(jobs, true, () => time),
      { initialProps: { jobs: [] as readonly JobDto[] } },
    );
    rerender({ jobs: [job("running")] });
    time = 2000;
    rerender({ jobs: [job("failed")] });
    time = 99_000;
    act(() => {
      vi.advanceTimersByTime(99_000);
    });
    expect(result.current.cards.cards.map((card) => card.id)).toEqual(["a"]);
    expect(result.current.lingering.size).toBe(0);
  });

  it("shows no card of a job of another window, but counts it", () => {
    const elsewhere = new Set(["there"]);
    const { result, rerender } = renderHook(
      ({ jobs }: { jobs: readonly JobDto[] }) => useJobCorner(jobs, true, () => 1, elsewhere),
      { initialProps: { jobs: [job("running", "here"), job("running", "there")] } },
    );
    expect(result.current.summary).toEqual(jobsSummary([job("running", "here"), job("running", "there")]));
    rerender({ jobs: [job("failed", "here"), job("failed", "there")] });
    expect(result.current.cards.cards.map(({ id }) => id)).toEqual(["here"]);
  });
});
