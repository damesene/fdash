import {
  type Job,
  MAX_DRAFT_SOURCES,
  OWNER_IDENTITY,
  type UserIdentity,
  unwrap,
  type VfsPath,
} from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { JobCoordinator } from "../jobs/job-coordinator.ts";
import { RootResolver } from "../mounts/root-resolver.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FakeWorkerPool } from "../testing/fake-job-control.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import {
  InMemoryBookmarkRepository,
  InMemoryTabSetRepository,
  InMemoryUserSettingsRepository,
} from "../testing/in-memory-settings-repositories.ts";
import { InMemoryUserDataStore } from "../testing/in-memory-user-data-store.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath as p } from "../testing/test-path.ts";
import { createUseCases } from "./use-cases.ts";

const sourcesOf = (job: Job) => (job.draft?.kind === "transfer" ? job.draft.sources : []);
const modeOf = (job: Job) => (job.draft?.kind === "transfer" ? job.draft.mode : undefined);
const guest: UserIdentity = { id: "guest" as never, displayName: "Guest" };

/** Use cases on the real `JobCoordinator` with fake workers, over two in-memory roots. */
function setup() {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/docs/a.txt", "a")
    .seedFile("/docs/b.txt", "b")
    .seedDir("/one/sub")
    .seedDir("/two");
  const windows = new InMemoryVfs({
    rootId: "windows" as never,
    clock,
    capabilities: { caseSensitive: false },
  }).seedFile("/A.txt", "A");
  const archive = new InMemoryVfs({ rootId: "archive" as never, clock, capabilities: { writable: false } })
    .seedFile("/r.txt", "r")
    .seedDir("/in");
  const roots = new InMemoryRootRegistry([media, windows, archive]);
  const fakes = jobTestDeps(clock);
  const pool = new FakeWorkerPool();
  const coordinator = new JobCoordinator({
    jobs: fakes.jobs,
    pool,
    events: fakes.events,
    clock,
    logger: new RecordingLogger(),
    limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
  });
  const useCases = createUseCases({
    ...fakes,
    scheduler: coordinator,
    roots,
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
    access: new FixedAccessPolicy("allow"),
    settings: new InMemoryUserSettingsRepository(),
    tabSets: new InMemoryTabSetRepository(),
    bookmarks: new InMemoryBookmarkRepository(),
    userData: new InMemoryUserDataStore([]),
    userDataKeys: [],
  });
  return { useCases, fakes, pool, coordinator, clock };
}

const sources = [p("/media/docs/a.txt"), p("/media/docs/b.txt")];

describe("clipboard drafts", () => {
  it("stores a copy or cut as a draft job and announces it to the user's clients", async () => {
    const { useCases, fakes } = setup();
    const { job } = unwrap(await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources }));
    expect(job).toMatchObject({
      status: "draft",
      ownerId: OWNER_IDENTITY.id,
      label: {
        kind: "move",
        items: { names: ["a.txt", "b.txt"], count: 2 },
      },
    });
    expect(modeOf(job)).toBe("cut");
    expect(unwrap(await fakes.jobs.get(job.id)).status).toBe("draft");
    expect(fakes.events.ofType("job.updated").map((event) => event.job.id)).toEqual([job.id]);
    const listed = unwrap(await useCases.listJobs.execute(OWNER_IDENTITY, ["draft"]));
    expect(listed.map((view) => view.job.id)).toEqual([job.id]);
  });

  it("drops duplicates by each root's case rules and refuses roots and unknown roots", async () => {
    const { useCases } = setup();
    const { job } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, {
        mode: "copy",
        sources: [p("/windows/A.txt"), p("/windows/a.txt"), p("/media/docs/a.txt"), p("/media/docs/A.txt")],
      }),
    );
    expect(sourcesOf(job).map(String)).toEqual(["/windows/A.txt", "/media/docs/a.txt", "/media/docs/A.txt"]);
    const code = async (paths: readonly VfsPath[]) => {
      const result = await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: paths });
      return result.ok ? "ok" : result.error.code;
    };
    expect(await code([p("/media")])).toBe("VALIDATION_ERROR");
    expect(await code([p("/nowhere/x")])).toBe("NOT_FOUND");
    expect(await code([])).toBe("VALIDATION_ERROR");
  });

  it("adds sources to a draft, also two additions at once, but not to someone else's", async () => {
    const { useCases, fakes } = setup();
    const { job } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: [p("/media/docs/a.txt")] }),
    );
    const [first, second] = await Promise.all([
      useCases.addToDraft.execute(OWNER_IDENTITY, job.id, [p("/media/docs/b.txt")]),
      useCases.addToDraft.execute(OWNER_IDENTITY, job.id, [p("/media/one"), p("/media/docs/a.txt")]),
    ]);
    expect(first.ok && second.ok).toBe(true);
    const stored = unwrap(await fakes.jobs.get(job.id));
    expect(sourcesOf(stored).map(String)).toEqual(["/media/docs/a.txt", "/media/docs/b.txt", "/media/one"]);
    expect(stored.label).toEqual({ kind: "copy", items: { names: ["a.txt", "b.txt"], count: 3 } });
    const foreign = await useCases.addToDraft.execute(guest, job.id, [p("/media/two")]);
    expect(!foreign.ok && foreign.error.code).toBe("NOT_FOUND");
  });

  it("turns a copy draft into the job of its first paste, with its id; a second paste is refused", async () => {
    const { useCases, fakes, pool } = setup();
    const { job: draft } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources }),
    );
    const pasted = unwrap(
      await useCases.pasteDraft.execute(OWNER_IDENTITY, draft.id, {
        targetDir: p("/media/one"),
        conflictPolicy: "rename",
      }),
    );
    expect(pasted.job.id).toBe(draft.id);
    expect(pasted.job.status).toBe("running");
    expect(pasted.job.plan?.id).toBe(draft.id);
    expect(pasted.job.plan?.conflictPolicy).toBe("rename");
    expect(pasted.job.plan?.operations).toEqual([
      { type: "copy", from: sources[0], to: p("/media/one/a.txt") },
      { type: "copy", from: sources[1], to: p("/media/one/b.txt") },
    ]);
    expect(pasted.job.label).toEqual({
      kind: "copy",
      items: { names: ["a.txt", "b.txt"], count: 2 },
      target: p("/media/one"),
    });
    const again = await useCases.pasteDraft.execute(OWNER_IDENTITY, draft.id, {
      targetDir: p("/media/two"),
      conflictPolicy: "skip",
    });
    expect(!again.ok && again.error.code).toBe("INVALID_TRANSITION");
    expect(pool.workers.map((worker) => worker.request.job.id)).toEqual([draft.id]);
    const stored = unwrap(await fakes.jobs.list({ owner: "all" }));
    expect(stored.map((job) => job.id)).toEqual([draft.id]);
    expect(stored[0]?.status).toBe("running");
  });

  it("turns a cut draft into the job of its first paste; a second paste is refused", async () => {
    const { useCases, fakes, pool } = setup();
    const { job: draft } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources }),
    );
    const pasted = unwrap(
      await useCases.pasteDraft.execute(OWNER_IDENTITY, draft.id, {
        targetDir: p("/media/one"),
        conflictPolicy: "skip",
      }),
    );
    expect(pasted.job.id).toBe(draft.id);
    expect(pasted.job.status).toBe("running");
    expect(pasted.job.plan?.operations.map((operation) => operation.type)).toEqual(["move", "move"]);
    expect(pasted.job.plan?.id).toBe(draft.id);
    expect(pool.workers).toHaveLength(1);
    const again = await useCases.pasteDraft.execute(OWNER_IDENTITY, draft.id, {
      targetDir: p("/media/two"),
      conflictPolicy: "skip",
    });
    expect(!again.ok && again.error.code).toBe("INVALID_TRANSITION");
    const added = await useCases.addToDraft.execute(OWNER_IDENTITY, draft.id, [p("/media/one")]);
    expect(!added.ok && added.error.code).toBe("INVALID_TRANSITION");
    expect(unwrap(await fakes.jobs.get(draft.id)).status).toBe("running");
  });

  it("pastes a cut draft once when two pastes arrive at the same time (M4-30)", async () => {
    const { useCases, fakes, pool } = setup();
    const { job: draft } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources }),
    );
    const results = await Promise.all(
      ["/media/one", "/media/two"].map((dir) =>
        useCases.pasteDraft.execute(OWNER_IDENTITY, draft.id, { targetDir: p(dir), conflictPolicy: "skip" }),
      ),
    );
    const done = results.filter((result) => result.ok);
    const refused = results.flatMap((result) => (result.ok ? [] : [result.error.code]));
    expect(done).toHaveLength(1);
    expect(refused).toEqual(["INVALID_TRANSITION"]);
    expect(pool.workers).toHaveLength(1);
    expect(unwrap(await fakes.jobs.get(draft.id)).status).toBe("running");
  });

  it("leaves the draft as it was when a paste fails its checks", async () => {
    const { useCases, fakes, pool } = setup();
    const { job: cut } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources: [p("/media/docs/a.txt")] }),
    );
    // The plan validator refuses the move: its target root is read-only.
    const readOnly = await useCases.pasteDraft.execute(OWNER_IDENTITY, cut.id, {
      targetDir: p("/archive/in"),
      conflictPolicy: "skip",
    });
    expect(!readOnly.ok && readOnly.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { issues: [{ code: "ROOT_READ_ONLY" }] },
    });
    const { job: copy } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: [p("/media/docs/a.txt")] }),
    );
    const notAFolder = await useCases.pasteDraft.execute(OWNER_IDENTITY, copy.id, {
      targetDir: p("/media/docs/b.txt"),
      conflictPolicy: "skip",
    });
    expect(!notAFolder.ok && notAFolder.error.code).toBe("NOT_A_DIRECTORY");
    const missing = await useCases.pasteDraft.execute(OWNER_IDENTITY, copy.id, {
      targetDir: p("/media/none"),
      conflictPolicy: "skip",
    });
    expect(!missing.ok && missing.error.code).toBe("NOT_FOUND");
    expect(unwrap(await fakes.jobs.get(cut.id)).status).toBe("draft");
    expect(unwrap(await fakes.jobs.get(copy.id)).status).toBe("draft");
    expect(pool.workers).toHaveLength(0);
  });

  it("clears a draft through discardJob with a job.removed event", async () => {
    const { useCases, fakes } = setup();
    const { job } = unwrap(await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources }));
    unwrap(await useCases.discardJob.execute(OWNER_IDENTITY, job.id));
    expect(fakes.events.ofType("job.removed")).toEqual([
      { type: "job.removed", jobId: job.id, ownerId: OWNER_IDENTITY.id },
    ]);
    const paste = await useCases.pasteDraft.execute(OWNER_IDENTITY, job.id, {
      targetDir: p("/media/one"),
      conflictPolicy: "skip",
    });
    expect(!paste.ok && paste.error.code).toBe("NOT_FOUND");
  });

  it("refuses a cut paste built from sources that changed meanwhile", async () => {
    const { useCases, coordinator, fakes } = setup();
    const { job: draft } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources: [p("/media/docs/a.txt")] }),
    );
    unwrap(await useCases.addToDraft.execute(OWNER_IDENTITY, draft.id, [p("/media/docs/b.txt")]));
    const { plan } = unwrap(
      await useCases.pasteDraft.execute(OWNER_IDENTITY, draft.id, {
        targetDir: p("/media/one"),
        conflictPolicy: "skip",
      }),
    ).job;
    expect(plan?.operations).toHaveLength(2);
    // The coordinator itself refuses a plan built from an older state of the draft.
    const { job: other } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources: [p("/media/one")] }),
    );
    const stale = await coordinator.consumeDraft(
      { ...other, draft: { kind: "transfer", mode: "cut", sources: [] } },
      plan as never,
    );
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");
    expect(unwrap(await fakes.jobs.get(other.id)).status).toBe("draft");
  });

  it("refuses a cut on a read-only root at once, in create and add; a copy is fine", async () => {
    const { useCases, fakes } = setup();
    const created = await useCases.createDraft.execute(OWNER_IDENTITY, {
      mode: "cut",
      sources: [p("/media/docs/a.txt"), p("/archive/r.txt")],
    });
    expect(!created.ok && created.error).toMatchObject({
      code: "ROOT_READ_ONLY",
      details: { path: "/archive/r.txt" },
    });
    expect(unwrap(await fakes.jobs.list({ owner: "all" }))).toEqual([]);
    const { job: cut } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources: [p("/media/docs/a.txt")] }),
    );
    const added = await useCases.addToDraft.execute(OWNER_IDENTITY, cut.id, [p("/archive/r.txt")]);
    expect(!added.ok && added.error.code).toBe("ROOT_READ_ONLY");
    expect(sourcesOf(unwrap(await fakes.jobs.get(cut.id))).map(String)).toEqual(["/media/docs/a.txt"]);
    const { job: copy } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: [p("/archive/r.txt")] }),
    );
    expect(sourcesOf(copy).map(String)).toEqual(["/archive/r.txt"]);
  });

  it("caps the merged draft at MAX_DRAFT_SOURCES items", async () => {
    const { useCases, fakes } = setup();
    const many = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, index) => p(`/media/docs/${prefix}${index}`));
    const { job } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, {
        mode: "copy",
        sources: many(MAX_DRAFT_SOURCES - 1, "a"),
      }),
    );
    const tooMany = await useCases.addToDraft.execute(OWNER_IDENTITY, job.id, many(2, "b"));
    expect(!tooMany.ok && tooMany.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { limit: MAX_DRAFT_SOURCES },
    });
    expect(sourcesOf(unwrap(await fakes.jobs.get(job.id)))).toHaveLength(MAX_DRAFT_SOURCES - 1);
    const full = unwrap(await useCases.addToDraft.execute(OWNER_IDENTITY, job.id, many(1, "b")));
    expect(sourcesOf(full.job)).toHaveLength(MAX_DRAFT_SOURCES);
  });

  it("refuses a paste into the folder the items are in, and a cut folder into its own subfolder", async () => {
    const { useCases, fakes, pool } = setup();
    const { job: copy } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: [p("/media/docs/a.txt")] }),
    );
    const sameFolder = await useCases.pasteDraft.execute(OWNER_IDENTITY, copy.id, {
      targetDir: p("/media/docs"),
      conflictPolicy: "rename",
    });
    expect(!sameFolder.ok && sameFolder.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { issues: [{ code: "CYCLE", message: "'/media/docs/a.txt' is already in this folder" }] },
    });
    const { job: cut } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources: [p("/media/one")] }),
    );
    const intoItself = await useCases.pasteDraft.execute(OWNER_IDENTITY, cut.id, {
      targetDir: p("/media/one/sub"),
      conflictPolicy: "skip",
    });
    expect(!intoItself.ok && intoItself.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { issues: [{ code: "CYCLE", message: "'/media/one' cannot be moved into itself" }] },
    });
    const cutSameFolder = await useCases.pasteDraft.execute(OWNER_IDENTITY, cut.id, {
      targetDir: p("/media"),
      conflictPolicy: "skip",
    });
    expect(!cutSameFolder.ok && cutSameFolder.error).toMatchObject({
      details: { issues: [{ code: "CYCLE", message: "'/media/one' is already in this folder" }] },
    });
    expect(unwrap(await fakes.jobs.get(cut.id)).status).toBe("draft");
    expect(pool.workers).toHaveLength(0);
  });

  it("expires old drafts with a job.removed event; a change already on its way never brings one back", async () => {
    const { useCases, fakes, coordinator, clock } = setup();
    const { job: copy } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: [p("/media/docs/a.txt")] }),
    );
    const { job: cut } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources: [p("/media/docs/b.txt")] }),
    );
    clock.advance(10);
    const { job: fresh } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: [p("/media/one")] }),
    );
    // Both requests have loaded and checked their draft when the expiry runs; their change reaches
    // the scheduler right after it.
    const expiries: number[] = [];
    const expireFirst = async () => {
      expiries.push(unwrap(await coordinator.expireDrafts(clock.now() - 5)));
    };
    const updateDraft = coordinator.updateDraft.bind(coordinator);
    const consumeDraft = coordinator.consumeDraft.bind(coordinator);
    coordinator.updateDraft = async (id, change) => {
      await expireFirst();
      return updateDraft(id, change);
    };
    coordinator.consumeDraft = async (basedOn, plan) => {
      await expireFirst();
      return consumeDraft(basedOn, plan);
    };
    const [added, pasted] = await Promise.all([
      useCases.addToDraft.execute(OWNER_IDENTITY, copy.id, [p("/media/two")]),
      useCases.pasteDraft.execute(OWNER_IDENTITY, cut.id, {
        targetDir: p("/media/two"),
        conflictPolicy: "skip",
      }),
    ]);
    expect(expiries.reduce((sum, count) => sum + count, 0)).toBe(2);
    expect(!added.ok && added.error.code).toBe("NOT_FOUND");
    expect(!pasted.ok && pasted.error.code).toBe("NOT_FOUND");
    expect(unwrap(await fakes.jobs.list({ owner: "all" })).map((job) => job.id)).toEqual([fresh.id]);
    const removed = fakes.events.ofType("job.removed");
    expect(removed.map((event) => event.jobId).sort()).toEqual([copy.id, cut.id].sort());
    expect(removed.every((event) => event.ownerId === OWNER_IDENTITY.id)).toBe(true);
  });

  it("dedupes with the case rule of roots another addition brought in meanwhile", async () => {
    const { useCases, fakes, coordinator } = setup();
    const { job } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: [p("/media/docs/a.txt")] }),
    );
    // Another addition lands between this request's read of the draft and its change: it brings
    // sources on a root this request has not resolved (stored as two spellings, as if that root
    // had been case-sensitive when they were added).
    const updateDraft = coordinator.updateDraft.bind(coordinator);
    let raced = false;
    coordinator.updateDraft = async (id, change) => {
      if (!raced) {
        raced = true;
        const current = unwrap(await fakes.jobs.get(id));
        unwrap(
          await fakes.jobs.save({
            ...current,
            draft: {
              kind: "transfer",
              mode: "copy",
              sources: [...(sourcesOf(current) ?? []), p("/windows/A.txt"), p("/windows/a.txt")],
            },
          }),
        );
      }
      return updateDraft(id, change);
    };
    const added = unwrap(await useCases.addToDraft.execute(OWNER_IDENTITY, job.id, [p("/media/docs/b.txt")]));
    expect(sourcesOf(added.job).map(String)).toEqual([
      "/media/docs/a.txt",
      "/windows/A.txt",
      "/media/docs/b.txt",
    ]);
  });
});
