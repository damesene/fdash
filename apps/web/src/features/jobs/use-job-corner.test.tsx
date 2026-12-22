// @vitest-environment happy-dom
import type { JobDto } from "@fdash-app/contracts";
import { JOB_CHIP_LINGER_MS } from "@fdash-app/web-core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useJobCorner } from "./use-job-corner.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const job = (status: JobDto["status"]): JobDto => ({
  id: "a",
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
});
