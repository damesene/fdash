import { describe, expect, it } from "vitest";
import type { JobId, PlanId, UserId } from "./ids.ts";
import { addToDraft, consumeCutDraft, createDraftJob, createPlanJob } from "./job-factory.ts";
import { createPlan } from "./plan.ts";
import { unwrap } from "./result.ts";
import { VfsPath } from "./vfs-path.ts";

const owner = "owner" as UserId;
const p = (text: string): VfsPath => unwrap(VfsPath.parseWire(text));
const plan = createPlan({
  id: "p1" as PlanId,
  title: "Move 1 item",
  origin: { kind: "core" },
  operations: [{ type: "move", from: p("media:/a"), to: p("media:/b/a") }],
  conflictPolicy: "ask",
});

describe("job factories", () => {
  it("creates a queued plan job owned by the caller", () => {
    const job = createPlanJob({ id: "j1" as JobId, ownerId: owner, plan, now: 10 });
    expect(job).toMatchObject({ status: "queued", kind: "plan", ownerId: owner, attempt: 1, createdAt: 10 });
    expect(job.label).toBe(plan.title);
  });

  it("rejects an empty draft", () => {
    const result = createDraftJob({ id: "j" as JobId, ownerId: owner, mode: "copy", sources: [], now: 1 });
    expect(result.ok ? undefined : result.error.code).toBe("VALIDATION_ERROR");
  });

  it("deduplicates draft sources, also when adding", () => {
    const draft = unwrap(
      createDraftJob({
        id: "j" as JobId,
        ownerId: owner,
        mode: "copy",
        sources: [p("media:/a"), p("media:/a")],
        now: 1,
      }),
    );
    expect(draft.draft?.sources).toHaveLength(1);
    const more = unwrap(addToDraft(draft, [p("media:/a"), p("media:/b")]));
    expect(more.draft?.sources.map(String)).toEqual(["media:/a", "media:/b"]);
  });

  it("only a draft accepts more items", () => {
    const job = createPlanJob({ id: "j1" as JobId, ownerId: owner, plan, now: 10 });
    expect(addToDraft(job, [p("media:/x")]).ok).toBe(false);
  });

  it("a cut draft becomes the queued job; a copy draft cannot be consumed", () => {
    const cut = unwrap(
      createDraftJob({ id: "j" as JobId, ownerId: owner, mode: "cut", sources: [p("media:/a")], now: 1 }),
    );
    const queued = unwrap(consumeCutDraft(cut, plan, 2));
    expect(queued).toMatchObject({ id: "j", status: "queued", plan });
    const copy = unwrap(
      createDraftJob({ id: "k" as JobId, ownerId: owner, mode: "copy", sources: [p("media:/a")], now: 1 }),
    );
    expect(consumeCutDraft(copy, plan, 2).ok).toBe(false);
  });
});
