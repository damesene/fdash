import {
  InMemoryRootRegistry,
  InMemoryVfs,
  testPath as p,
  RecordingLogger,
} from "@fdash-app/application/testing";
import {
  createPlan,
  createPlanJob,
  domainError,
  type JobId,
  OWNER_IDENTITY,
  type PlanId,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { AnnouncedPartials, REMOVAL_LIMIT_MS } from "./announced-partials.ts";

const partial = p("/media/out/.fdash-partial-job-1-1");

function setup() {
  const media = new InMemoryVfs({ rootId: "media" as never, clock: { now: () => 1 } });
  const plan = createPlan({
    id: "plan-1" as PlanId,
    title: "Test",
    origin: { kind: "core" },
    operations: [{ type: "copy", from: p("/media/a"), to: p("/media/out/a") }],
    conflictPolicy: "ask",
  });
  const job = createPlanJob({ id: "job-1" as JobId, ownerId: OWNER_IDENTITY.id, plan, now: 1 });
  const partials = new AnnouncedPartials(job);
  unwrap(partials.announce("0", { rootId: "media", segments: partial.segments.map(String) }));
  return { media, partials, roots: new InMemoryRootRegistry([media]), logger: new RecordingLogger() };
}

/** Timers that end every pause at once but never reach the limit; they note the pauses. */
function pausing(pauses: number[]) {
  return {
    setTimeout: (callback: () => void, ms: number) => {
      if (ms === REMOVAL_LIMIT_MS) return;
      pauses.push(ms);
      queueMicrotask(callback);
    },
    clearTimeout: () => undefined,
  };
}

/** What Windows answers while another program holds the file. */
const held = { ok: false, error: domainError("PERMISSION_DENIED", "Held") } as const;

describe("AnnouncedPartials", () => {
  it("lets the job end when the disk of a partial file does not answer", async () => {
    const { media, partials, roots, logger } = setup();
    let answer: () => void = () => undefined;
    media.remove = () => new Promise((resolve) => (answer = () => resolve({ ok: true, value: undefined })));
    const waiting: (() => void)[] = [];
    const removed = partials.removeAll(roots, logger, {
      setTimeout: (callback) => waiting.push(callback),
      clearTimeout: () => undefined,
    });
    for (const callback of waiting) callback();
    expect(await removed).toEqual([partial]);
    expect(logger.records).toHaveLength(1);
    answer();
  });

  it("removes a file that is held for a moment with another try, and says nothing", async () => {
    const { media, partials, roots, logger } = setup();
    let tries = 0;
    media.remove = async () => {
      tries += 1;
      return tries < 3 ? held : { ok: true, value: undefined };
    };
    const pauses: number[] = [];
    expect(await partials.removeAll(roots, logger, pausing(pauses))).toEqual([]);
    expect(tries).toBe(3);
    expect(pauses).toEqual([50, 100]);
    expect(logger.records).toEqual([]);
  });

  it("gives up on a file that stays held, and names it so the next start removes it", async () => {
    const { media, partials, roots, logger } = setup();
    media.remove = async () => held;
    const pauses: number[] = [];
    expect(await partials.removeAll(roots, logger, pausing(pauses))).toEqual([partial]);
    expect(pauses).toEqual([50, 100, 200, 400, 800]);
    expect(logger.records).toHaveLength(1);
  });
});
