import { OWNER_IDENTITY, type UserIdentity, unwrap, VfsPath } from "@fdash/domain";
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
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { createUseCases } from "./use-cases.ts";

const p = (text: string) => unwrap(VfsPath.parseText(text));
const guest: UserIdentity = { id: "guest" as never, displayName: "Guest" };

/** Use cases on the real `JobCoordinator` with fake workers, over two in-memory roots. */
function setup() {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/docs/a.txt", "a")
    .seedFile("/docs/b.txt", "b")
    .seedDir("/one")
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
  });
  return { useCases, fakes, pool, coordinator };
}

const sources = [p("media:/docs/a.txt"), p("media:/docs/b.txt")];

describe("clipboard drafts", () => {
  it("stores a copy or cut as a draft job and announces it to the user's clients", async () => {
    const { useCases, fakes } = setup();
    const { job } = unwrap(await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources }));
    expect(job).toMatchObject({ status: "draft", ownerId: OWNER_IDENTITY.id, label: "Cut 2 item(s)" });
    expect(job.draft?.mode).toBe("cut");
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
        sources: [p("windows:/A.txt"), p("windows:/a.txt"), p("media:/docs/a.txt"), p("media:/docs/A.txt")],
      }),
    );
    expect(job.draft?.sources.map(String)).toEqual([
      "windows:/A.txt",
      "media:/docs/a.txt",
      "media:/docs/A.txt",
    ]);
    const code = async (paths: readonly VfsPath[]) => {
      const result = await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: paths });
      return result.ok ? "ok" : result.error.code;
    };
    expect(await code([p("media:/")])).toBe("VALIDATION_ERROR");
    expect(await code([p("nowhere:/x")])).toBe("NOT_FOUND");
    expect(await code([])).toBe("VALIDATION_ERROR");
  });

  it("adds sources to a draft, also two additions at once, but not to someone else's", async () => {
    const { useCases, fakes } = setup();
    const { job } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: [p("media:/docs/a.txt")] }),
    );
    const [first, second] = await Promise.all([
      useCases.addToDraft.execute(OWNER_IDENTITY, job.id, [p("media:/docs/b.txt")]),
      useCases.addToDraft.execute(OWNER_IDENTITY, job.id, [p("media:/one"), p("media:/docs/a.txt")]),
    ]);
    expect(first.ok && second.ok).toBe(true);
    const stored = unwrap(await fakes.jobs.get(job.id));
    expect(stored.draft?.sources.map(String)).toEqual([
      "media:/docs/a.txt",
      "media:/docs/b.txt",
      "media:/one",
    ]);
    expect(stored.label).toBe("Copy 3 item(s)");
    const foreign = await useCases.addToDraft.execute(guest, job.id, [p("media:/two")]);
    expect(!foreign.ok && foreign.error.code).toBe("NOT_FOUND");
  });

  it("pastes a copy draft as a new job each time and keeps the draft", async () => {
    const { useCases, fakes, pool } = setup();
    const { job: draft } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources }),
    );
    const first = unwrap(
      await useCases.pasteDraft.execute(OWNER_IDENTITY, draft.id, {
        targetDir: p("media:/one"),
        conflictPolicy: "skip",
      }),
    );
    const second = unwrap(
      await useCases.pasteDraft.execute(OWNER_IDENTITY, draft.id, {
        targetDir: p("media:/two"),
        conflictPolicy: "rename",
      }),
    );
    expect(first.job.id).not.toBe(draft.id);
    expect(second.job.id).not.toBe(first.job.id);
    expect(first.job.plan?.operations).toEqual([
      { type: "copy", from: sources[0], to: p("media:/one/a.txt") },
      { type: "copy", from: sources[1], to: p("media:/one/b.txt") },
    ]);
    expect(second.job.plan?.conflictPolicy).toBe("rename");
    expect(pool.workers.map((worker) => worker.request.job.id)).toEqual([first.job.id, second.job.id]);
    expect(unwrap(await fakes.jobs.get(draft.id)).status).toBe("draft");
  });

  it("turns a cut draft into the job of its first paste; a second paste is refused", async () => {
    const { useCases, fakes, pool } = setup();
    const { job: draft } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources }),
    );
    const pasted = unwrap(
      await useCases.pasteDraft.execute(OWNER_IDENTITY, draft.id, {
        targetDir: p("media:/one"),
        conflictPolicy: "skip",
      }),
    );
    expect(pasted.job.id).toBe(draft.id);
    expect(pasted.job.status).toBe("running");
    expect(pasted.job.plan?.operations.map((operation) => operation.type)).toEqual(["move", "move"]);
    expect(pasted.job.plan?.id).toBe(draft.id);
    expect(pool.workers).toHaveLength(1);
    const again = await useCases.pasteDraft.execute(OWNER_IDENTITY, draft.id, {
      targetDir: p("media:/two"),
      conflictPolicy: "skip",
    });
    expect(!again.ok && again.error.code).toBe("INVALID_TRANSITION");
    const added = await useCases.addToDraft.execute(OWNER_IDENTITY, draft.id, [p("media:/one")]);
    expect(!added.ok && added.error.code).toBe("INVALID_TRANSITION");
    expect(unwrap(await fakes.jobs.get(draft.id)).status).toBe("running");
  });

  it("leaves the draft as it was when a paste fails its checks", async () => {
    const { useCases, fakes, pool } = setup();
    const { job: cut } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources: [p("archive:/r.txt")] }),
    );
    const readOnly = await useCases.pasteDraft.execute(OWNER_IDENTITY, cut.id, {
      targetDir: p("media:/one"),
      conflictPolicy: "skip",
    });
    expect(!readOnly.ok && readOnly.error.code).toBe("VALIDATION_ERROR");
    const { job: copy } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: [p("media:/docs/a.txt")] }),
    );
    const notAFolder = await useCases.pasteDraft.execute(OWNER_IDENTITY, copy.id, {
      targetDir: p("media:/docs/b.txt"),
      conflictPolicy: "skip",
    });
    expect(!notAFolder.ok && notAFolder.error.code).toBe("NOT_A_DIRECTORY");
    const missing = await useCases.pasteDraft.execute(OWNER_IDENTITY, copy.id, {
      targetDir: p("media:/none"),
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
      targetDir: p("media:/one"),
      conflictPolicy: "skip",
    });
    expect(!paste.ok && paste.error.code).toBe("NOT_FOUND");
  });

  it("refuses a cut paste built from sources that changed meanwhile", async () => {
    const { useCases, coordinator, fakes } = setup();
    const { job: draft } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources: [p("media:/docs/a.txt")] }),
    );
    unwrap(await useCases.addToDraft.execute(OWNER_IDENTITY, draft.id, [p("media:/docs/b.txt")]));
    const { plan } = unwrap(
      await useCases.pasteDraft.execute(OWNER_IDENTITY, draft.id, {
        targetDir: p("media:/one"),
        conflictPolicy: "skip",
      }),
    ).job;
    expect(plan?.operations).toHaveLength(2);
    // The coordinator itself refuses a plan built from an older state of the draft.
    const { job: other } = unwrap(
      await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "cut", sources: [p("media:/one")] }),
    );
    const stale = await coordinator.consumeDraft(
      { ...other, draft: { mode: "cut", sources: [] } },
      plan as never,
    );
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");
    expect(unwrap(await fakes.jobs.get(other.id)).status).toBe("draft");
  });
});
