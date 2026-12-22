import { DEFAULT_CRASH_POLICY } from "@fdash-app/application";
import {
  discovered,
  FakeClock,
  FakeIdentityProvider,
  FakePluginHostPool,
  FakeUrlSigner,
  FakeWorkerPool,
  FixedAccessPolicy,
  InMemoryJobRepository,
  InMemoryPlanStore,
  InMemoryPluginAssetReader,
  InMemoryPluginDiscovery,
  InMemoryPluginPackageManager,
  InMemoryPluginSettingsRepository,
  InMemoryPluginStateRepository,
  InMemoryRootRegistry,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  InMemoryVfs,
  RecordingEventPublisher,
  RecordingLogger,
  SequentialIdGenerator,
  testPluginManifest,
} from "@fdash-app/application/testing";
import { defineUserData } from "@fdash-app/contracts";
import {
  createDownloadJob,
  createDraftJob,
  createPlan,
  createPlanJob,
  createUploadJob,
  type JobId,
  type JobStatus,
  OWNER_IDENTITY,
  ok,
  type PlanId,
  unwrap,
  VfsPath,
} from "@fdash-app/domain";
import { z } from "zod";
import { createCore } from "../core/create-core.ts";
import { createCoreApi } from "../dispatch/core-api.ts";

/**
 * A core API on in-memory adapters with one of everything a route can name: a file, a plan, jobs
 * in each state, a draft, an upload and a download job, per-user data, a plugin with a command, a
 * download operation and a page, a staged package and a pending removal.
 */
export const FILE = unwrap(VfsPath.parseText("/media/docs/a.txt"));
export const OUT = unwrap(VfsPath.parseText("/media/out"));
export const SEEDED_PLAN = "plan-seeded" as PlanId;
export const RUNNING_JOB = "job-running";
export const INTERRUPTED_JOB = "job-interrupted";
export const FINISHED_JOB = "job-finished";
export const FAILED_JOB = "job-failed";
export const DRAFT_JOB = "job-draft";
export const UPLOAD_JOB = "job-upload";
export const DOWNLOAD_JOB = "job-download";
export const PLUGIN = "checksum";
export const COMMAND = "checksum.sha256";
export const NEW_PACKAGE = "new.fdash-plugin";
export const STAGED_TOKEN = "staged-token-0001";
export const OS_ROOT = "/srv/media";

const NOTES = defineUserData({
  key: "notes",
  shape: "document",
  schema: z.array(z.string()),
  schemaVersion: 1,
  limits: {},
  empty: [],
});
const SETS = defineUserData({
  key: "sets",
  shape: "collection",
  schema: z.object({ name: z.string() }),
  schemaVersion: 1,
  limits: { maxItems: 5 },
});

function checksumPlugin() {
  const base = testPluginManifest(PLUGIN);
  return testPluginManifest(PLUGIN, {
    contributes: {
      ...base.contributes,
      commands: [{ id: COMMAND, title: "SHA-256", placements: ["contextMenu"], keys: [], variants: [] }],
      operations: [
        {
          id: "pack",
          title: "Pack",
          output: "file",
          download: { label: "Zip archive", extension: ".zip", mime: "application/zip" },
        },
      ],
      settings: { type: "object", properties: { greeting: { type: "string" } } },
      columns: [{ id: `${PLUGIN}.size`, title: "Size", type: "number" }],
      viewers: [
        {
          id: `${PLUGIN}.view`,
          title: "View",
          page: "ui/index.html",
          fileTypes: [],
          extensions: [".txt"],
          mimeTypes: [],
          mobile: true,
        },
      ],
    },
    permissions: { fs: "read", network: [] },
    capabilities: { requires: [], uses: ["operation.download"] },
  });
}

export async function buildApi(options: { decision?: "allow" | "deny"; identifies?: boolean } = {}) {
  const clock = new FakeClock();
  const access = new FixedAccessPolicy(options.decision ?? "allow");
  const logger = new RecordingLogger();
  const jobs = new InMemoryJobRepository();
  const plans = new InMemoryPlanStore(clock);
  const events = new RecordingEventPublisher();
  const userData = new InMemoryUserDataStore(
    [
      { key: "notes", shape: "document" },
      { key: "sets", shape: "collection", maxItems: 5 },
    ],
    { notes: [] },
  );
  unwrap(
    await userData.saveItem(
      OWNER_IDENTITY.id,
      "sets",
      { id: "kept", value: { name: "k" }, updatedAt: 0 },
      undefined,
    ),
  );
  const packages = new InMemoryPluginPackageManager();
  packages.packages.set(NEW_PACKAGE, testPluginManifest("newplug"));
  packages.installed.set(PLUGIN, "1.0.0");
  const urlSigner = new FakeUrlSigner();
  const hosts = new FakePluginHostPool();
  hosts.behaviour = () => ok({ type: "none" });
  const core = createCore({
    roots: new InMemoryRootRegistry([
      new InMemoryVfs({ rootId: "media" as never, clock }).seedFile("/docs/a.txt", "a").seedDir("/out"),
    ]),
    identity: new FakeIdentityProvider(options.identifies === false ? null : OWNER_IDENTITY),
    access,
    logger,
    clock,
    ids: new SequentialIdGenerator("id"),
    settings: new InMemoryUserSettingsRepository(),
    userData,
    userDataDefinitions: [NOTES, SETS],
    jobs,
    plans,
    pool: new FakeWorkerPool(),
    events,
    limits: {
      maxConcurrent: 4,
      maxConcurrentPerRoot: 2,
      fastLaneSlots: 2,
      maxWriteFileBytes: 1024 * 1024,
      maxUploadBytes: 1024 * 1024,
      jobRetentionMs: 60_000,
      draftExpiryMs: 60_000,
    },
    plugins: {
      discovery: new InMemoryPluginDiscovery([discovered(checksumPlugin())]),
      state: new InMemoryPluginStateRepository(),
      hosts,
      offer: { sdkVersions: ["0.1.0"], capabilities: [] },
      limits: { callTimeoutMs: 5_000, idleMs: 60_000, crashPolicy: DEFAULT_CRASH_POLICY },
      assets: new InMemoryPluginAssetReader().seed(`/plugins/${PLUGIN}`, "ui/index.html", "<p>"),
      urlSigner,
      packages,
      settings: new InMemoryPluginSettingsRepository(),
    },
    lifecycle: { startId: "start", restart: async () => undefined },
  });
  unwrap(await core.plugins.load());
  await seedJobs(core, jobs, plans);
  unwrap(await packages.stageInstall({ fileName: NEW_PACKAGE, data: bytes("1") }));
  unwrap(await packages.stageRemove(PLUGIN, { deleteData: false }));
  const api = createCoreApi(core, { version: "test", clock, osPaths: [OS_ROOT] });
  return { api, core, access, logger, events, urlSigner };
}

async function seedJobs(
  core: ReturnType<typeof createCore>,
  jobs: InMemoryJobRepository,
  plans: InMemoryPlanStore,
): Promise<void> {
  const owner = OWNER_IDENTITY.id;
  const plan = createPlan({
    id: SEEDED_PLAN,
    title: "Delete",
    origin: { kind: "core" },
    operations: [{ type: "delete", path: FILE }],
    conflictPolicy: "skip",
  });
  await plans.put(plan, owner);
  const seeded = async (id: string, status: JobStatus) =>
    jobs.save({ ...createPlanJob({ id: id as JobId, ownerId: owner, plan, now: 0 }), status });
  await seeded(RUNNING_JOB, "running");
  await seeded(INTERRUPTED_JOB, "interrupted");
  await seeded(FINISHED_JOB, "succeeded");
  await seeded(FAILED_JOB, "failed");
  await jobs.saveReport(FINISHED_JOB as JobId, {
    columns: [{ id: "name", title: "Name", kind: "text" }],
    rows: [{ name: "a.txt" }],
  });
  const draft = createDraftJob({
    id: DRAFT_JOB as JobId,
    ownerId: owner,
    mode: "copy",
    sources: [FILE],
    now: 0,
    isCaseSensitive: () => true,
  });
  await jobs.save(unwrap(draft));
  const upload = {
    target: OUT,
    files: [{ path: ["sent.txt" as never], size: 1 }],
    folders: [],
    conflictPolicy: "ask" as const,
  };
  const uploadJob = createUploadJob({ id: UPLOAD_JOB as JobId, ownerId: owner, run: upload, now: 0 });
  unwrap(await core.coordinator.uploads.startUpload(unwrap(uploadJob), upload));
  const download = {
    pluginId: PLUGIN,
    operationId: "pack",
    sources: [FILE],
    fileName: "a.txt.zip" as never,
    mime: "application/zip",
  };
  const downloadJob = createDownloadJob({ id: DOWNLOAD_JOB as JobId, ownerId: owner, run: download, now: 0 });
  unwrap(await core.coordinator.downloads.createDownload(unwrap(downloadJob), download));
}

/** A request body of the given text. */
export async function* bytes(text: string): AsyncGenerator<Uint8Array> {
  yield new TextEncoder().encode(text);
}
