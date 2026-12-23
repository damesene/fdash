import { describe, expect, it } from "vitest";
import { testWorkers } from "./test-workers.ts";

describe("testWorkers", () => {
  it.each([
    [2, 3],
    [3, 3],
    [4, 3],
    [8, 6],
    [16, 8],
    [64, 8],
  ])("gives a machine with %i threads %i workers", (threads, workers) => {
    expect(testWorkers(threads)).toBe(workers);
  });

  it("takes an override and refuses one that is no count", () => {
    expect(testWorkers(16, "5")).toBe(5);
    expect(testWorkers(16, "")).toBe(8);
    for (const bad of ["0", "-1", "2.5", "many"])
      expect(() => testWorkers(16, bad), bad).toThrow("FDASH_TEST_WORKERS");
  });
});
