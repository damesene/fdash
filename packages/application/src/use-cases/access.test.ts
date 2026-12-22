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
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import { PluginManager } from "../plugins/plugin-manager.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryUserSettingsRepository } from "../testing/in-memory-settings-repositories.ts";
import { InMemoryUserDataStore } from "../testing/in-memory-user-data-store.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginSettingsRepository,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { InMemoryPluginPackageManager } from "../testing/plugin-package-fakes.ts";
import { FakeUrlSigner, InMemoryPluginAssetReader } from "../testing/plugin-page-fakes.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { createUseCases, type UseCases } from "./use-cases.ts";

/**
 * A3: no use case acts without asking the AccessPolicy. Every use case from `createUseCases` must
 * have a probe here (the first test fails otherwise); each probe runs it under a deny-all policy and
 * asserts it was refused or showed nothing, and that the policy was asked.
 */

type Probe = (useCases: UseCases) => Promise<"denied" | "nothingVisible" | "allowed">;

const file = unwrap(VfsPath.parseText("/media/docs/a.txt"));
const denied = (result: { readonly ok: boolean }) => (result.ok ? "allowed" : "denied");
const SEEDED_PLAN = "plan-seeded" as PlanId;
const RUNNING_JOB = "job-running";
const INTERRUPTED_JOB = "job-interrupted";
const FINISHED_JOB = "job-finished";
const FAILED_JOB = "job-failed";
const DRAFT_JOB = "job-draft";
const UPLOAD_JOB = "job-upload";
const DOWNLOAD_JOB = "job-download";
const PLUGIN = "checksum";
const NEW_PACKAGE = "new.fdash-plugin";
const STAGED_TOKEN = "staged-token-0001";
const IDLE_VIEW = { status: "idle", pendingChanges: false, runningJobs: 0, startId: "start" } as const;
const COMMAND = "checksum.sha256";

const PROBES: Record<keyof UseCases, Probe> = {
  listRoots: async (useCases) =>
    (await useCases.listRoots.execute(OWNER_IDENTITY)).length === 0 ? "nothingVisible" : "allowed",
  getRoot: async (useCases) => denied(await useCases.getRoot.execute(OWNER_IDENTITY, file)),
  listMountProviders: async (useCases) =>
    denied(await useCases.listMountProviders.execute(OWNER_IDENTITY, file)),
  // Under allow-all no plugin of the probe opens a text file: refused as UNSUPPORTED, not by access.
  openMount: async (useCases) => {
    const opened = await useCases.openMount.execute(OWNER_IDENTITY, file);
    return opened.ok || opened.error.code === "UNSUPPORTED" ? "allowed" : "denied";
  },
  listDirectory: async (useCases) =>
    denied(await useCases.listDirectory.execute(OWNER_IDENTITY, file.rootPath, { showHidden: true })),
  statEntry: async (useCases) => denied(await useCases.statEntry.execute(OWNER_IDENTITY, file)),
  readContent: async (useCases) => denied(await useCases.readContent.execute(OWNER_IDENTITY, file)),
  getSettings: async (useCases) => denied(await useCases.getSettings.execute(OWNER_IDENTITY)),
  updateSettings: async (useCases) =>
    denied(await useCases.updateSettings.execute(OWNER_IDENTITY, { showHidden: true }, 0)),
  preparePlan: async (useCases) =>
    denied(await useCases.preparePlan.execute(OWNER_IDENTITY, { kind: "delete", paths: [file] })),
  getPlan: async (useCases) => denied(await useCases.getPlan.execute(OWNER_IDENTITY, SEEDED_PLAN)),
  discardPlan: async (useCases) => denied(await useCases.discardPlan.execute(OWNER_IDENTITY, SEEDED_PLAN)),
  submitPlan: async (useCases) => denied(await useCases.submitPlan.execute(OWNER_IDENTITY, SEEDED_PLAN)),
  listJobs: async (useCases) => {
    const listed = await useCases.listJobs.execute(OWNER_IDENTITY);
    if (!listed.ok) return "denied";
    return listed.value.length === 0 ? "nothingVisible" : "allowed";
  },
  getJob: async (useCases) => denied(await useCases.getJob.execute(OWNER_IDENTITY, RUNNING_JOB as JobId)),
  cancelJob: async (useCases) =>
    denied(await useCases.cancelJob.execute(OWNER_IDENTITY, RUNNING_JOB as JobId)),
  answerJob: async (useCases) =>
    denied(
      await useCases.answerJob.execute(OWNER_IDENTITY, RUNNING_JOB as JobId, {
        questionId: "q",
        resolution: "skip",
        applyToAll: false,
      }),
    ),
  resumeJob: async (useCases) =>
    denied(await useCases.resumeJob.execute(OWNER_IDENTITY, INTERRUPTED_JOB as JobId)),
  retryJob: async (useCases) => denied(await useCases.retryJob.execute(OWNER_IDENTITY, FAILED_JOB as JobId)),
  uploadFile: async (useCases) =>
    denied(
      await useCases.uploadFile.execute(OWNER_IDENTITY, {
        dir: VfsPath.fromSegments("media" as never, []),
        name: "u.txt" as never,
        data: (async function* () {
          yield new Uint8Array([1]);
        })(),
        conflict: "fail",
      }),
    ),
  createUploadJob: async (useCases) =>
    denied(
      await useCases.createUploadJob.execute(OWNER_IDENTITY, {
        target: unwrap(VfsPath.parseText("/media/out")),
        files: [{ path: ["u.txt" as never], size: 1 }],
        folders: [],
        conflictPolicy: "ask",
      }),
    ),
  sendUploadFile: async (useCases) =>
    denied(
      await useCases.sendUploadFile.execute(
        OWNER_IDENTITY,
        UPLOAD_JOB as JobId,
        0,
        (async function* () {
          yield new Uint8Array([1]);
        })(),
      ),
    ),
  createDownloadJob: async (useCases) =>
    denied(
      await useCases.createDownloadJob.execute(OWNER_IDENTITY, {
        sources: [file],
        pluginId: PLUGIN,
        operationId: "pack",
      }),
    ),
  openDownload: async (useCases) =>
    denied(await useCases.openDownload.execute(OWNER_IDENTITY, DOWNLOAD_JOB as JobId)),
  discardJob: async (useCases) =>
    denied(await useCases.discardJob.execute(OWNER_IDENTITY, FINISHED_JOB as JobId)),
  clearFinishedJobs: async (useCases) => {
    const cleared = await useCases.clearFinishedJobs.execute(OWNER_IDENTITY);
    if (!cleared.ok) return "denied";
    return cleared.value === 0 ? "nothingVisible" : "allowed";
  },
  getUserData: async (useCases) => denied(await useCases.getUserData.execute(OWNER_IDENTITY, "notes")),
  saveUserDocument: async (useCases) =>
    denied(await useCases.saveUserDocument.execute(OWNER_IDENTITY, "notes", ["note"], 0)),
  saveUserDataItem: async (useCases) =>
    denied(
      await useCases.saveUserDataItem.execute(OWNER_IDENTITY, "sets", { id: "new", value: 1 }, undefined),
    ),
  deleteUserDataItem: async (useCases) =>
    denied(await useCases.deleteUserDataItem.execute(OWNER_IDENTITY, "sets", "kept", 1)),
  createDraft: async (useCases) =>
    denied(await useCases.createDraft.execute(OWNER_IDENTITY, { mode: "copy", sources: [file] })),
  addToDraft: async (useCases) =>
    denied(await useCases.addToDraft.execute(OWNER_IDENTITY, DRAFT_JOB as JobId, [file])),
  pasteDraft: async (useCases) =>
    denied(
      await useCases.pasteDraft.execute(OWNER_IDENTITY, DRAFT_JOB as JobId, {
        targetDir: unwrap(VfsPath.parseText("/media/out")),
        conflictPolicy: "skip",
      }),
    ),
  startDraft: async (useCases) =>
    denied(
      await useCases.startDraft.execute(OWNER_IDENTITY, DRAFT_JOB as JobId, {
        targetDir: unwrap(VfsPath.parseText("/media/out")),
      }),
    ),
  listPlugins: async (useCases) => {
    const listed = await useCases.listPlugins.execute(OWNER_IDENTITY);
    if (!listed.ok) return "denied";
    return listed.value.plugins.length === 0 ? "nothingVisible" : "allowed";
  },
  enablePlugin: async (useCases) => denied(await useCases.enablePlugin.execute(OWNER_IDENTITY, PLUGIN)),
  disablePlugin: async (useCases) => denied(await useCases.disablePlugin.execute(OWNER_IDENTITY, PLUGIN)),
  stagePluginInstall: async (useCases) =>
    denied(
      await useCases.stagePluginInstall.execute(OWNER_IDENTITY, {
        fileName: NEW_PACKAGE,
        data: (async function* () {
          yield new Uint8Array([1]);
        })(),
      }),
    ),
  confirmPluginInstall: async (useCases) =>
    denied(await useCases.confirmPluginInstall.execute(OWNER_IDENTITY, STAGED_TOKEN)),
  removePlugin: async (useCases) =>
    denied(await useCases.removePlugin.execute(OWNER_IDENTITY, PLUGIN, { deleteData: false })),
  cancelPluginChange: async (useCases) =>
    denied(await useCases.cancelPluginChange.execute(OWNER_IDENTITY, PLUGIN)),
  getRestartState: async (useCases) => denied(await useCases.getRestartState.execute(OWNER_IDENTITY)),
  requestRestart: async (useCases) =>
    denied(await useCases.requestRestart.execute(OWNER_IDENTITY, "afterJobs")),
  cancelRestart: async (useCases) => denied(await useCases.cancelRestart.execute(OWNER_IDENTITY)),
  invokePluginCommand: async (useCases) =>
    denied(
      await useCases.invokePluginCommand.execute(OWNER_IDENTITY, PLUGIN, COMMAND, {
        selection: [file],
        layout: "dual",
        pointer: "fine",
      }),
    ),
  computePluginColumn: async (useCases) =>
    denied(await useCases.computePluginColumn.execute(OWNER_IDENTITY, PLUGIN, "checksum.size", [file])),
  submitPluginForm: async (useCases) => {
    // The plugin answers the command with a form (see `build`); the probe answers that form.
    const opened = await useCases.invokePluginCommand.execute(OWNER_IDENTITY, PLUGIN, COMMAND, {
      selection: [file],
      layout: "dual",
      pointer: "fine",
    });
    const formId = opened.ok && opened.value.type === "form" ? opened.value.form.id : "form-1";
    return denied(await useCases.submitPluginForm.execute(OWNER_IDENTITY, PLUGIN, formId, {}));
  },
  cancelPluginForm: async (useCases) =>
    denied(await useCases.cancelPluginForm.execute(OWNER_IDENTITY, PLUGIN, "form-1")),
  getJobReport: async (useCases) =>
    denied(await useCases.getJobReport.execute(OWNER_IDENTITY, FINISHED_JOB as JobId)),
  readPluginAsset: async (useCases) =>
    denied(await useCases.readPluginAsset.execute(OWNER_IDENTITY, PLUGIN, "1.0.0", "ui/index.html")),
  createFileUrl: async (useCases) =>
    denied(await useCases.createFileUrl.execute(OWNER_IDENTITY, PLUGIN, file)),
  getPluginSettings: async (useCases) =>
    denied(await useCases.getPluginSettings.execute(OWNER_IDENTITY, PLUGIN)),
  updatePluginSettings: async (useCases) =>
    denied(
      await useCases.updatePluginSettings.execute(
        OWNER_IDENTITY,
        PLUGIN,
        { set: { greeting: "Hi" }, clear: [] },
        0,
      ),
    ),
  getFileHints: async (useCases) =>
    denied(
      await useCases.getFileHints.execute(
        OWNER_IDENTITY,
        [{ path: file, probe: true, rendition: true }],
        128,
      ),
    ),
  readRendition: async (useCases) => {
    // The token of an allowed hints request; under deny-all a token made by hand for the same file.
    const hints = await useCases.getFileHints.execute(OWNER_IDENTITY, [{ path: file, rendition: true }], 128);
    const hint = hints.ok ? hints.value[0]?.rendition : undefined;
    const token =
      hint !== undefined && "token" in hint
        ? hint.token
        : new FakeUrlSigner().sign(
            JSON.stringify({
              v: "r1",
              p: file.toString(),
              u: "owner",
              s: 1,
              m: 0,
              g: PLUGIN,
              n: "1.0.0",
              r: "text",
              e: 128,
            }),
          );
    return denied(await useCases.readRendition.execute(token));
  },
  readContentByCapability: async (useCases) =>
    denied(
      await useCases.readContentByCapability.execute(
        new FakeUrlSigner().sign(
          JSON.stringify({ v: 1, p: file.toString(), u: "owner", g: PLUGIN, e: Number.MAX_SAFE_INTEGER }),
        ),
      ),
    ),
};

async function build(decision: "allow" | "deny") {
  const clock = new FakeClock();
  const access = new FixedAccessPolicy(decision);
  const roots = new InMemoryRootRegistry([
    new InMemoryVfs({ rootId: "media" as never, clock }).seedFile("/docs/a.txt", "a").seedDir("/out"),
    new InMemoryVfs({ rootId: "backup" as never, clock }),
  ]);
  const resolver = new RootResolver({ registry: roots, clock, idleGraceMs: 1000 });
  const jobDeps = jobTestDeps(clock);
  const plan = createPlan({
    id: SEEDED_PLAN,
    title: "Delete",
    origin: { kind: "core" },
    operations: [{ type: "delete", path: file }],
    conflictPolicy: "skip",
  });
  void jobDeps.plans.put(plan, OWNER_IDENTITY.id);
  const seeded = (id: string, status: JobStatus) =>
    void jobDeps.jobs.save({
      ...createPlanJob({ id: id as JobId, ownerId: OWNER_IDENTITY.id, plan, now: 0 }),
      status,
    });
  seeded(RUNNING_JOB, "running");
  seeded(INTERRUPTED_JOB, "interrupted");
  seeded(FINISHED_JOB, "succeeded");
  seeded(FAILED_JOB, "failed");
  void jobDeps.jobs.saveReport(FINISHED_JOB as JobId, {
    columns: [{ id: "name", title: "Name", kind: "text" }],
    rows: [{ name: "a.txt" }],
  });
  void jobDeps.jobs.save(
    unwrap(
      createDraftJob({
        id: DRAFT_JOB as JobId,
        ownerId: OWNER_IDENTITY.id,
        mode: "copy",
        sources: [file],
        now: 0,
        isCaseSensitive: () => true,
      }),
    ),
  );
  const upload = {
    target: unwrap(VfsPath.parseText("/media/out")),
    files: [{ path: ["sent.txt" as never], size: 1 }],
    folders: [],
    conflictPolicy: "ask" as const,
  };
  unwrap(
    await jobDeps.uploads.startUpload(
      unwrap(createUploadJob({ id: UPLOAD_JOB as JobId, ownerId: OWNER_IDENTITY.id, run: upload, now: 0 })),
      upload,
    ),
  );
  const download = {
    pluginId: PLUGIN,
    operationId: "pack",
    sources: [file],
    fileName: "a.txt.zip" as never,
    mime: "application/zip",
  };
  unwrap(
    await jobDeps.downloads.createDownload(
      unwrap(
        createDownloadJob({ id: DOWNLOAD_JOB as JobId, ownerId: OWNER_IDENTITY.id, run: download, now: 0 }),
      ),
      download,
    ),
  );
  const userDataKeys = [
    { key: "notes", shape: "document" as const },
    { key: "sets", shape: "collection" as const },
  ];
  const userData = new InMemoryUserDataStore(userDataKeys);
  unwrap(
    await userData.saveItem(OWNER_IDENTITY.id, "sets", { id: "kept", value: 1, updatedAt: 0 }, undefined),
  );
  const packages = new InMemoryPluginPackageManager();
  packages.packages.set(NEW_PACKAGE, testPluginManifest("newplug"));
  packages.installed.set(PLUGIN, "1.0.0");
  const plugins = new PluginManager({
    packages,
    discovery: new InMemoryPluginDiscovery([
      discovered(
        testPluginManifest(PLUGIN, {
          contributes: {
            ...testPluginManifest(PLUGIN).contributes,
            commands: [
              { id: COMMAND, title: "SHA-256", placements: ["contextMenu"], keys: [], variants: [] },
            ],
            operations: [
              {
                id: "pack",
                title: "Pack",
                output: "file",
                download: { label: "Zip archive", extension: ".zip", mime: "application/zip" },
              },
            ],
            settings: { type: "object", properties: { greeting: { type: "string" } } },
            columns: [{ id: "checksum.size", title: "Size", type: "number" }],
            renditions: [{ id: "text", fileTypes: [], extensions: [".txt"] }],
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
          capabilities: { requires: [], uses: ["operation.download", "renditions"] },
        }),
      ),
    ]),
    state: new InMemoryPluginStateRepository(),
    events: jobDeps.events,
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: [] },
  });
  unwrap(await plugins.load());
  // A package staged for confirmation and a removal to cancel.
  const staged = await packages.stageInstall({
    fileName: NEW_PACKAGE,
    data: (async function* () {
      yield new Uint8Array([1]);
    })(),
  });
  expect(unwrap(staged).token).toBe(STAGED_TOKEN);
  unwrap(await packages.stageRemove(PLUGIN, { deleteData: false }));
  return {
    access,
    useCases: createUseCases({
      roots,
      resolver,
      access,
      settings: new InMemoryUserSettingsRepository(),
      userData,
      userDataKeys,
      ...jobDeps,
      plugins,
      packages,
      restart: {
        view: () => IDLE_VIEW,
        request: async () => ok(IDLE_VIEW),
        cancel: async () => ok(IDLE_VIEW),
      },
      pluginHosts: {
        stop: async () => undefined,
        // A command opens a form; its answer runs the command again, which then does nothing.
        call: async (_pluginId, call) =>
          ok(
            call.method === "commands.invoke" && call.context.formValues === undefined
              ? {
                  type: "openForm",
                  form: { title: "Ask", schema: { type: "object", properties: {} }, submitCommand: COMMAND },
                }
              : call.method === "columns.compute"
                ? call.entries.map(() => 1)
                : call.method === "renditions.render"
                  ? {
                      format: "webp",
                      width: 1,
                      height: 1,
                      bytes: (async function* () {
                        yield new Uint8Array([1]);
                      })(),
                    }
                  : { type: "none" },
          ) as never,
      },
      pluginAssets: new InMemoryPluginAssetReader().seed(`/plugins/${PLUGIN}`, "ui/index.html", "<p>"),
      pluginSettings: new InMemoryPluginSettingsRepository(),
    }),
  };
}

describe("access policy coverage", () => {
  it("has a probe for every use case", async () => {
    expect(Object.keys((await build("allow")).useCases).sort()).toEqual(Object.keys(PROBES).sort());
  });

  it.each(Object.entries(PROBES))(
    "%s refuses or hides everything under a deny-all policy",
    async (_name, probe) => {
      const { access, useCases } = await build("deny");
      expect(await probe(useCases)).not.toBe("allowed");
      expect(access.checks.length).toBeGreaterThan(0);
    },
  );

  it.each(Object.entries(PROBES))("%s works under the v1 allow-all policy", async (_name, probe) => {
    const { access, useCases } = await build("allow");
    expect(await probe(useCases)).toBe("allowed");
    expect(access.checks.length).toBeGreaterThan(0);
  });
});
