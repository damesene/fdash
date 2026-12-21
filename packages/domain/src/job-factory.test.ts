import { describe, expect, it } from "vitest";
import type { JobId, PlanId, UserId } from "./ids.ts";
import type { Job } from "./job.ts";
import { addToDraft, consumeDraft, createDraftJob, createPlanJob, MAX_DRAFT_SOURCES } from "./job-factory.ts";
import { createPlan } from "./plan.ts";
import { unwrap } from "./result.ts";
import { VfsPath } from "./vfs-path.ts";

const owner = "owner" as UserId;
const sourcesOf = (job: Job) => (job.draft?.kind === "transfer" ? job.draft.sources : []);
const sensitive = () => true;
const p = (text: string): VfsPath => unwrap(VfsPath.parseText(text));
const plan = createPlan({
  id: "p1" as PlanId,
  title: "Move 1 item",
  origin: { kind: "core" },
  operations: [{ type: "move", from: p("/media/a"), to: p("/media/b/a") }],
  conflictPolicy: "ask",
});

describe("job factories", () => {
  it("creates a queued plan job owned by the caller", () => {
    const job = createPlanJob({ id: "j1" as JobId, ownerId: owner, plan, now: 10 });
    expect(job).toMatchObject({ status: "queued", kind: "plan", ownerId: owner, attempt: 1, createdAt: 10 });
    expect(job.label).toEqual({ kind: "move", items: { names: ["a"], count: 1 }, target: p("/media/b") });
  });

  it("rejects an empty draft", () => {
    const result = createDraftJob({
      id: "j" as JobId,
      ownerId: owner,
      mode: "copy",
      sources: [],
      now: 1,
      isCaseSensitive: sensitive,
    });
    expect(result.ok ? undefined : result.error.code).toBe("VALIDATION_ERROR");
  });

  it("deduplicates draft sources, also when adding", () => {
    const draft = unwrap(
      createDraftJob({
        id: "j" as JobId,
        ownerId: owner,
        mode: "copy",
        sources: [p("/media/a"), p("/media/a")],
        now: 1,
        isCaseSensitive: sensitive,
      }),
    );
    expect(sourcesOf(draft)).toHaveLength(1);
    const more = unwrap(addToDraft(draft, [p("/media/a"), p("/media/b")], sensitive));
    expect(sourcesOf(more).map(String)).toEqual(["/media/a", "/media/b"]);
    expect(more.label).toEqual({ kind: "copy", items: { names: ["a", "b"], count: 2 } });
  });

  it("treats paths differing only in case as one item on case-onlyMediaIsCaseSensitive roots", () => {
    const onlyMediaIsCaseSensitive = (rootId: string) => rootId === "media";
    const draft = unwrap(
      createDraftJob({
        id: "j" as JobId,
        ownerId: owner,
        mode: "cut",
        sources: [p("/mac/Foo"), p("/mac/foo"), p("/media/Foo"), p("/media/foo")],
        now: 1,
        isCaseSensitive: onlyMediaIsCaseSensitive,
      }),
    );
    expect(sourcesOf(draft).map(String)).toEqual(["/mac/Foo", "/media/Foo", "/media/foo"]);
    expect(draft.label).toEqual({ kind: "move", items: { names: ["Foo", "Foo"], count: 3 } });
    const more = unwrap(addToDraft(draft, [p("/mac/FOO")], onlyMediaIsCaseSensitive));
    expect(sourcesOf(more)).toHaveLength(3);
  });

  it("caps a draft at MAX_DRAFT_SOURCES items after dropping duplicates, also when adding", () => {
    const many = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, index) => p(`/media/${prefix}${index}`));
    const create = (sources: readonly VfsPath[]) =>
      createDraftJob({
        id: "j" as JobId,
        ownerId: owner,
        mode: "copy",
        sources,
        now: 1,
        isCaseSensitive: sensitive,
      });
    const tooMany = create(many(MAX_DRAFT_SOURCES + 1, "a"));
    expect(!tooMany.ok && tooMany.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { limit: MAX_DRAFT_SOURCES, count: MAX_DRAFT_SOURCES + 1 },
    });
    const full = unwrap(create([...many(MAX_DRAFT_SOURCES, "a"), p("/media/a0")]));
    expect(sourcesOf(full)).toHaveLength(MAX_DRAFT_SOURCES);
    expect(addToDraft(full, [p("/media/a1")], sensitive).ok).toBe(true);
    const added = addToDraft(full, [p("/media/b")], sensitive);
    expect(!added.ok && added.error.code).toBe("VALIDATION_ERROR");
  });

  it("keeps a label it is given (a retry keeps its failed job's)", () => {
    const label = { kind: "text", text: "Copy 2 items" } as const;
    expect(createPlanJob({ id: "j1" as JobId, ownerId: owner, plan, now: 10, label }).label).toBe(label);
  });

  it("only a draft accepts more items", () => {
    const job = createPlanJob({ id: "j1" as JobId, ownerId: owner, plan, now: 10 });
    expect(addToDraft(job, [p("/media/x")], sensitive).ok).toBe(false);
  });

  it("a copy or cut draft becomes the queued job itself, with its id, once", () => {
    for (const [mode, kind] of [
      ["cut", "move"],
      ["copy", "copy"],
    ] as const) {
      const draft = unwrap(
        createDraftJob({
          id: "j" as JobId,
          ownerId: owner,
          mode,
          sources: [p("/media/a")],
          now: 1,
          isCaseSensitive: sensitive,
        }),
      );
      expect(draft.label).toEqual({ kind, items: { names: ["a"], count: 1 } });
      const paste = createPlan({
        id: "j" as PlanId,
        title: "Paste",
        origin: { kind: "core" },
        operations: [{ type: kind, from: p("/media/a"), to: p("/media/b/a") }],
        conflictPolicy: "ask",
      });
      const queued = unwrap(consumeDraft(draft, paste, 2));
      expect(queued).toMatchObject({ id: "j", status: "queued", plan: paste, createdAt: 1 });
      // Pasted, its label names the target too.
      expect(queued.label).toEqual({ kind, items: { names: ["a"], count: 1 }, target: p("/media/b") });
      expect(consumeDraft(queued, paste, 3).ok).toBe(false);
    }
    const job = createPlanJob({ id: "q" as JobId, ownerId: owner, plan, now: 1 });
    expect(consumeDraft(job, plan, 2).ok).toBe(false);
  });
});
