import {
  createTemplateDraftJob,
  type EntryName,
  type JobId,
  OWNER_IDENTITY,
  type UserIdentity,
  unwrap,
} from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { JobCoordinator } from "../jobs/job-coordinator.ts";
import { RootResolver } from "../mounts/root-resolver.ts";
import { PluginManager } from "../plugins/plugin-manager.ts";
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
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath as p } from "../testing/test-path.ts";
import { createUseCases } from "./use-cases.ts";

const guest: UserIdentity = { id: "guest" as never, displayName: "Guest" };
const name = (text: string) => text as EntryName;

/** `StartDraft` on the real `JobCoordinator` with fake workers and a plugin declaring `unpack`. */
async function setup() {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/in/backup.zip", "zip")
    .seedFile("/docs/a.txt", "a")
    .seedDir("/out");
  const archive = new InMemoryVfs({
    rootId: "archive" as never,
    clock,
    capabilities: { writable: false },
  }).seedDir("/in");
  const roots = new InMemoryRootRegistry([media, archive]);
  const fakes = jobTestDeps(clock);
  const manifest = testPluginManifest("archive-zip", { version: "1.1.0" });
  const plugins = new PluginManager({
    discovery: new InMemoryPluginDiscovery([
      discovered({
        ...manifest,
        contributes: {
          ...manifest.contributes,
          operations: [{ id: "unpack", title: "Unpack", output: "directory" }],
        },
      }),
    ]),
    state: new InMemoryPluginStateRepository(),
    events: fakes.events,
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: [] },
  });
  unwrap(await plugins.load());
  const coordinator = new JobCoordinator({
    jobs: fakes.jobs,
    pool: new FakeWorkerPool(),
    events: fakes.events,
    clock,
    logger: new RecordingLogger(),
    limits: { maxConcurrent: 4, maxConcurrentPerRoot: 2, fastLaneSlots: 2 },
  });
  const useCases = createUseCases({
    ...fakes,
    plugins,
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
  const template = unwrap(
    await coordinator.createDraft(
      unwrap(
        createTemplateDraftJob({
          id: "t1" as JobId,
          ownerId: OWNER_IDENTITY.id,
          pluginId: "archive-zip",
          pluginVersion: "1.1.0",
          title: "Unpack backup.zip",
          operations: [
            {
              operationId: "unpack",
              input: null,
              inputs: [p("/media/in/backup.zip")],
              declaredOutputs: [[name("backup")]],
            },
          ],
          conflictPolicy: "skip",
          now: clock.now(),
        }),
      ),
    ),
  );
  return { useCases, fakes, coordinator, clock, template, plugins };
}

describe("StartDraft", () => {
  it("runs a plan template into the folder given at Start, with its own conflict policy, once", async () => {
    const { useCases, fakes, template } = await setup();
    const { job } = unwrap(
      await useCases.startDraft.execute(OWNER_IDENTITY, template.id, {
        targetDir: p("/media/out"),
        conflictPolicy: "ask",
      }),
    );
    expect(job).toMatchObject({
      id: "t1",
      status: "running",
      label: { kind: "plugin", pluginId: "archive-zip", title: "Unpack backup.zip" },
    });
    expect(job.plan).toMatchObject({
      id: "t1",
      conflictPolicy: "skip",
      origin: { kind: "plugin", pluginId: "archive-zip" },
      operations: [
        {
          type: "pluginOperation",
          pluginId: "archive-zip",
          operationId: "unpack",
          inputs: [p("/media/in/backup.zip")],
          declaredOutputs: [p("/media/out/backup")],
        },
      ],
    });
    expect(fakes.events.ofType("job.updated").at(-1)?.job.id).toBe("t1");
    const again = await useCases.startDraft.execute(OWNER_IDENTITY, template.id, {
      targetDir: p("/media/out"),
    });
    expect(!again.ok && again.error.code).toBe("INVALID_TRANSITION");
  });

  it("starts a copy or cut draft like pasteDraft: the same job, asking about conflicts unless told otherwise", async () => {
    const { useCases, fakes, template } = await setup();
    for (const mode of ["copy", "cut"] as const) {
      const { job: draft } = unwrap(
        await useCases.createDraft.execute(OWNER_IDENTITY, { mode, sources: [p("/media/docs/a.txt")] }),
      );
      const { job } = unwrap(
        await useCases.startDraft.execute(OWNER_IDENTITY, draft.id, { targetDir: p("/media/out") }),
      );
      expect(job.id).toBe(draft.id);
      expect(job.status).not.toBe("draft");
      expect(job.plan).toMatchObject({
        id: draft.id,
        conflictPolicy: "ask",
        operations: [{ type: mode === "copy" ? "copy" : "move" }],
      });
      const again = await useCases.startDraft.execute(OWNER_IDENTITY, draft.id, {
        targetDir: p("/media/out"),
      });
      expect(!again.ok && again.error.code).toBe("INVALID_TRANSITION");
    }
    const waiting = unwrap(await fakes.jobs.list({ owner: "all", statuses: ["draft"] }));
    expect(waiting.map((job) => job.id)).toEqual([template.id]);
  });

  it("leaves the template waiting when Start fails its checks", async () => {
    const { useCases, fakes, template, plugins } = await setup();
    const readOnly = await useCases.startDraft.execute(OWNER_IDENTITY, template.id, {
      targetDir: p("/archive/in"),
    });
    expect(!readOnly.ok && readOnly.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { issues: [{ code: "ROOT_READ_ONLY" }] },
    });
    const other = await useCases.startDraft.execute(guest, template.id, { targetDir: p("/media/out") });
    expect(!other.ok && other.error.code).toBe("NOT_FOUND");
    unwrap(await plugins.disable("archive-zip"));
    const disabled = await useCases.startDraft.execute(OWNER_IDENTITY, template.id, {
      targetDir: p("/media/out"),
    });
    expect(disabled.ok).toBe(false);
    expect(unwrap(await fakes.jobs.get(template.id)).status).toBe("draft");
  });

  it("expires a waiting template like a clipboard draft", async () => {
    const { fakes, coordinator, clock, template } = await setup();
    clock.advance(10);
    expect(unwrap(await coordinator.expireDrafts(clock.now() - 5))).toBe(1);
    expect((await fakes.jobs.get(template.id)).ok).toBe(false);
    expect(fakes.events.ofType("job.removed").map((event) => event.jobId)).toEqual([template.id]);
  });
});
