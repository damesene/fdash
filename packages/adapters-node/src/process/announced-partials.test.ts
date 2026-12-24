import {
  InMemoryRootRegistry,
  InMemoryVfs,
  testPath as p,
  RecordingLogger,
} from "@fdash-app/application/testing";
import {
  createPlan,
  createPlanJob,
  type JobId,
  OWNER_IDENTITY,
  type PlanId,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { AnnouncedPartials } from "./announced-partials.ts";

describe("AnnouncedPartials", () => {
  it("lets the job end when the disk of a partial file does not answer", async () => {
    const clock = { now: () => 1 };
    const media = new InMemoryVfs({ rootId: "media" as never, clock });
    let answer: () => void = () => undefined;
    media.remove = () => new Promise((resolve) => (answer = () => resolve({ ok: true, value: undefined })));
    const plan = createPlan({
      id: "plan-1" as PlanId,
      title: "Test",
      origin: { kind: "core" },
      operations: [{ type: "copy", from: p("/media/a"), to: p("/media/out/a") }],
      conflictPolicy: "ask",
    });
    const job = createPlanJob({ id: "job-1" as JobId, ownerId: OWNER_IDENTITY.id, plan, now: 1 });
    const partials = new AnnouncedPartials(job);
    unwrap(partials.announce("0", { rootId: "media", segments: ["out", ".fdash-partial-job-1-1"] }));
    const logger = new RecordingLogger();
    const waiting: (() => void)[] = [];
    const removed = partials.removeAll(new InMemoryRootRegistry([media]), logger, {
      setTimeout: (callback) => waiting.push(callback),
      clearTimeout: () => undefined,
    });
    for (const callback of waiting) callback();
    expect((await removed).map(String)).toEqual(["/media/out/.fdash-partial-job-1-1"]);
    expect(logger.records).toHaveLength(1);
    answer();
  });
});
