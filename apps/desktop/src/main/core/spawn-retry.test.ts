import { describe, expect, it } from "vitest";
import { spawnRetryingBusy } from "./spawn-retry.ts";

/** A spawn that fails with `codes`, one after another, and then starts. */
function failing(...codes: string[]) {
  let calls = 0;
  const spawn = () => {
    const code = codes[calls];
    calls += 1;
    if (code !== undefined) throw Object.assign(new Error(`spawn ${code}`), { code });
    return "started";
  };
  return { spawn, calls: () => calls };
}

describe("spawnRetryingBusy", () => {
  it("tries again while the pipes are busy", () => {
    const { spawn, calls } = failing("EBUSY", "EBUSY");
    expect(spawnRetryingBusy(spawn)).toBe("started");
    expect(calls()).toBe(3);
  });

  it("gives up after some tries", () => {
    const { spawn, calls } = failing(...Array<string>(20).fill("EBUSY"));
    expect(() => spawnRetryingBusy(spawn)).toThrow("spawn EBUSY");
    expect(calls()).toBe(5);
  });

  it("does not repeat another failure", () => {
    const { spawn, calls } = failing("EACCES");
    expect(() => spawnRetryingBusy(spawn)).toThrow("spawn EACCES");
    expect(calls()).toBe(1);
  });
});
