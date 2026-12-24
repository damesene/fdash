import { describe, expect, it } from "vitest";
import type { Repeats } from "./options.ts";
import type { ProcessSample, ProcessTree } from "./process-tree.ts";
import { runScenario } from "./runner.ts";
import type { BenchContext, Scenario } from "./scenario.ts";

const row = (pid: number, role: string): ProcessSample => ({
  pid,
  ppid: 0,
  role,
  memory: { pssKiB: 10 },
  cpuMs: 0,
});

const REPEATS: Repeats = {
  warmup: 0,
  repetitions: 1,
  heavyRepetitions: 1,
  coldStarts: 1,
  workerStarts: 1,
  unseenRetries: 3,
  settleMs: 0,
};

/** A core whose worker lives from `start` until a sample saw it. */
class FakeCore implements ProcessTree {
  readonly rootPid = 1;
  #seen: (() => void) | undefined;

  start(): Promise<void> {
    return new Promise((resolve) => {
      this.#seen = resolve;
    });
  }

  async snapshot() {
    const seen = this.#seen;
    this.#seen = undefined;
    seen?.();
    const worker = seen === undefined ? [] : [row(2, "worker")];
    return { processes: [row(1, "server"), ...worker], totalCpuMs: 0 };
  }
}

/** Its worker ends unseen in every repetition before `seenIn`. */
function run(core: FakeCore, seenIn: number, repeats: Repeats) {
  const ran: number[] = [];
  const scenario: Scenario = {
    id: "copy",
    title: "Copy",
    mustSee: "worker",
    units: { ms: "ms" },
    parameters: () => ({}),
    async run(_context, repetition) {
      ran.push(repetition);
      if (repetition >= seenIn) await core.start();
      return { ms: repetition };
    },
  };
  const events = { resetCounts: () => undefined, report: () => undefined };
  const context = { sizes: {}, events } as unknown as BenchContext;
  return runScenario(scenario, context, repeats, core).then((result) => ({ result, ran }));
}

describe("a scenario whose worker must be seen", () => {
  it("runs again until a sample saw the worker, and measures only what was planned", async () => {
    const { result, ran } = await run(new FakeCore(), 2, REPEATS);
    expect(ran).toEqual([0, 1, 2]);
    expect(result.memory?.peak.byRole.worker).toEqual({ processes: 1, pssKiB: 10 });
    expect(result.metrics.ms?.samples).toEqual([0]);
  });

  it("gives up after the allowed repetitions, and a full run never repeats", async () => {
    expect((await run(new FakeCore(), 99, REPEATS)).ran).toEqual([0, 1, 2, 3]);
    const full = await run(new FakeCore(), 99, { ...REPEATS, unseenRetries: 0 });
    expect(full.ran).toEqual([0]);
    expect(full.result.memory?.peak.byRole.worker).toBeUndefined();
  });
});
