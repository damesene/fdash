import { describe, expect, it } from "vitest";
import { SlowCalls } from "./slow-calls.ts";

function after(times: readonly number[]): SlowCalls {
  const calls = new SlowCalls();
  for (const ms of times) calls.took(ms);
  return calls;
}

const fast = (count: number) => Array.from({ length: count }, () => 0.01);

describe("SlowCalls", () => {
  it("takes a root as slow when a quarter of its calls are, and tells it once", () => {
    const calls = new SlowCalls();
    const told: boolean[] = [];
    for (let index = 0; index < 64; index += 1) told.push(calls.took(index % 4 === 0 ? 3 : 0.01));
    expect(calls.slow).toBe(true);
    expect(told.filter(Boolean)).toHaveLength(1);
  });

  it("does not mind single slow calls, however many files there are", () => {
    const calls = Array.from({ length: 1000 }, () => [...fast(31), 9]).flat();
    expect(after(calls).slow).toBe(false);
  });

  it("does not mind one very long call: a disk that wakes up or writes its cache out", () => {
    expect(after([9_000, ...fast(200), 400, ...fast(200)]).slow).toBe(false);
  });

  it("takes a root as slow when calls are very long again and again", () => {
    expect(after([9_000, ...fast(20), 200]).slow).toBe(true);
  });
});
