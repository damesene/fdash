import type { RequestMeta } from "@fdash-app/application";
import { FakeUrlSigner } from "@fdash-app/application/testing";
import type { RouteName } from "@fdash-app/contracts";
import { OWNER_IDENTITY } from "@fdash-app/domain";
import type { ApiOutcome, ApiRequest } from "../dispatch/api-types.ts";
import type { CoreApi } from "../dispatch/core-api.ts";
import { toPathDto, toSegmentDto } from "../wire/path-dto.ts";
import {
  bytes,
  COMMAND,
  DOWNLOAD_JOB,
  DRAFT_JOB,
  FAILED_JOB,
  FILE,
  FINISHED_JOB,
  INTERRUPTED_JOB,
  NEW_PACKAGE,
  OUT,
  PLUGIN,
  RUNNING_JOB,
  SEEDED_PLAN,
  STAGED_TOKEN,
  UPLOAD_JOB,
} from "./api-fixture.ts";

interface ProbeContext {
  readonly api: CoreApi;
}

export interface Probe {
  /** A valid request for the seeded core. */
  readonly request: ApiRequest;
  /** Runs the route with `request` (the probe's own, or one a test changed). */
  readonly run: (context: ProbeContext, request: ApiRequest) => Promise<ApiOutcome<unknown>>;
  /** For routes that list: whether the answer shows nothing (a deny-all policy hides everything). */
  readonly empty?: (value: unknown) => boolean;
  /** Routes that make no access check, with the reason. */
  readonly public?: string;
}

export const META: RequestMeta = { headers: {} };

const file = toPathDto(FILE);
const out = toPathDto(OUT);
const fileText = FILE.toString();
/** A capability token for the seeded file, as the fixture's `FakeUrlSigner` signs it. */
const capabilityToken = new FakeUrlSigner().sign(
  JSON.stringify({ v: 1, p: fileText, u: OWNER_IDENTITY.id, g: PLUGIN, e: Number.MAX_SAFE_INTEGER }),
);

/** A rendition token for the seeded file, as the fixture's `FakeUrlSigner` signs it; it never expires. */
const renditionToken = new FakeUrlSigner().sign(
  JSON.stringify({
    v: "r2",
    p: fileText,
    u: OWNER_IDENTITY.id,
    s: 1,
    m: 0,
    g: PLUGIN,
    n: "1.0.0",
    r: "text",
    e: 128,
    x: Number.MAX_SAFE_INTEGER,
  }),
);

/** A JSON route with its valid request. */
const json = (name: Parameters<CoreApi["handle"]>[0], request: ApiRequest = {}) => ({
  request,
  run: ({ api }: ProbeContext, given: ApiRequest) => api.handle(name, given, META),
});

const listed = (key: string) => (value: unknown) =>
  ((value as Record<string, unknown[]>)[key] ?? []).length === 0;

/** Runs a stream route: `prepare`, then the core side of its stream. */
async function stream<T>(
  prepared: Promise<ApiOutcome<T>>,
  serve: (input: T) => Promise<ApiOutcome<unknown>>,
): Promise<ApiOutcome<unknown>> {
  const input = await prepared;
  return input.ok ? serve(input.value) : input;
}

const all = (pick: (size: number) => { ok: true; value: undefined }) => pick;
const whole = all(() => ({ ok: true, value: undefined }));

/** One probe per route of the contracts (A3 for the core API): `dispatcher.test.ts` runs them. */
export const PROBES: Record<RouteName, Probe> = {
  health: { ...json("health"), public: "the health check answers without a caller (brief 9)" },
  me: { ...json("me"), public: "the caller's own identity, no resource" },
  getSettings: { ...json("getSettings") },
  updateSettings: { ...json("updateSettings", { body: { showHidden: true }, baseRevision: 0 }) },
  getUserData: { ...json("getUserData", { params: { key: "notes" } }) },
  saveUserDocument: {
    ...json("saveUserDocument", { params: { key: "notes" }, body: { value: ["n"] }, baseRevision: 0 }),
  },
  saveUserDataItem: {
    ...json("saveUserDataItem", { params: { key: "sets", id: "new" }, body: { value: { name: "n" } } }),
  },
  deleteUserDataItem: {
    ...json("deleteUserDataItem", { params: { key: "sets", id: "kept" }, baseRevision: 1 }),
  },
  listRoots: { ...json("listRoots"), empty: listed("roots") },
  listMountProviders: { ...json("listMountProviders", { query: { source: fileText } }) },
  openMount: { ...json("openMount", { body: { source: file } }) },
  getRoot: { ...json("getRoot", { query: { path: fileText } }) },
  listDirectory: { ...json("listDirectory", { query: { path: "/media" } }) },
  stat: { ...json("stat", { query: { path: fileText } }) },
  parsePath: {
    ...json("parsePath", { query: { path: fileText } }),
    public: "syntax only: nothing is read",
  },
  content: {
    request: { query: { path: fileText } },
    run: ({ api }, request) =>
      stream(api.prepare("content", request, META), async (input) => {
        const opened = api.streams.content(input);
        return opened.ok ? opened.value.read(whole) : opened;
      }),
  },
  upload: {
    request: { query: { dir: "/media/out", name: "u.txt" } },
    run: ({ api }, request) =>
      stream(api.prepare("upload", request, META), async (input) => {
        const { outcome } = await api.streams.upload(
          input,
          bytes("u"),
          new AbortController().signal,
          undefined,
        );
        return outcome;
      }),
  },
  transferPlan: {
    ...json("transferPlan", {
      body: { kind: "copy", sources: [file], targetDir: out, conflictPolicy: "ask" },
    }),
  },
  mkdirPlan: { ...json("mkdirPlan", { body: { parent: out, name: toSegmentDto("new" as never) } }) },
  foldersPlan: {
    ...json("foldersPlan", { body: { parent: out, folders: [[toSegmentDto("new" as never)]] } }),
  },
  renamePlan: { ...json("renamePlan", { body: { path: file, newName: toSegmentDto("b.txt" as never) } }) },
  deletePlan: { ...json("deletePlan", { body: { paths: [file] } }) },
  getPlan: { ...json("getPlan", { params: { id: SEEDED_PLAN } }) },
  discardPlan: { ...json("discardPlan", { params: { id: SEEDED_PLAN } }) },
  submitJob: { ...json("submitJob", { body: { planId: SEEDED_PLAN } }) },
  createDraft: { ...json("createDraft", { body: { kind: "copy", sources: [file] } }) },
  addToDraft: { ...json("addToDraft", { params: { id: DRAFT_JOB }, body: { sources: [file] } }) },
  pasteDraft: {
    ...json("pasteDraft", { params: { id: DRAFT_JOB }, body: { targetDir: out, conflictPolicy: "skip" } }),
  },
  startDraft: { ...json("startDraft", { params: { id: DRAFT_JOB }, body: { targetDir: out } }) },
  listJobs: { ...json("listJobs"), empty: listed("jobs") },
  getJob: { ...json("getJob", { params: { id: RUNNING_JOB } }) },
  getJobReport: { ...json("getJobReport", { params: { id: FINISHED_JOB } }) },
  cancelJob: { ...json("cancelJob", { params: { id: RUNNING_JOB } }) },
  answerJob: {
    ...json("answerJob", {
      params: { id: RUNNING_JOB },
      body: { questionId: "q", resolution: "skip", applyToAll: false },
    }),
  },
  resumeJob: { ...json("resumeJob", { params: { id: INTERRUPTED_JOB } }) },
  retryJob: { ...json("retryJob", { params: { id: FAILED_JOB } }) },
  discardJob: { ...json("discardJob", { params: { id: FINISHED_JOB } }) },
  clearFinishedJobs: {
    ...json("clearFinishedJobs"),
    empty: (value) => (value as { removed: number }).removed === 0,
  },
  createUploadJob: {
    ...json("createUploadJob", {
      body: {
        targetDir: out,
        files: [{ path: [toSegmentDto("u.txt" as never)], size: 1 }],
        folders: [],
        conflictPolicy: "ask",
      },
    }),
  },
  sendUploadFile: {
    request: { params: { id: UPLOAD_JOB, index: "0" } },
    run: ({ api }, request) =>
      stream(api.prepare("sendUploadFile", request, META), (input) =>
        api.streams.sendUploadFile(input, bytes("s"), new AbortController().signal, undefined),
      ),
  },
  createDownloadJob: {
    ...json("createDownloadJob", { body: { sources: [file], pluginId: PLUGIN, operationId: "pack" } }),
  },
  downloadJob: {
    request: { params: { id: DOWNLOAD_JOB } },
    run: ({ api }, request) =>
      stream(api.prepare("downloadJob", request, META), (input) => api.streams.downloadJob(input)),
  },
  listPlugins: { ...json("listPlugins"), empty: listed("plugins") },
  enablePlugin: { ...json("enablePlugin", { params: { id: PLUGIN } }) },
  disablePlugin: { ...json("disablePlugin", { params: { id: PLUGIN } }) },
  installPlugin: {
    request: { query: { name: NEW_PACKAGE } },
    run: ({ api }, request) =>
      stream(api.prepare("installPlugin", request, META), (input) =>
        api.streams.installPlugin(input, bytes("p"), 1),
      ),
  },
  confirmPluginInstall: { ...json("confirmPluginInstall", { params: { token: STAGED_TOKEN } }) },
  removePlugin: { ...json("removePlugin", { params: { id: PLUGIN } }) },
  cancelPluginChange: { ...json("cancelPluginChange", { params: { id: PLUGIN } }) },
  getPluginSettings: { ...json("getPluginSettings", { params: { id: PLUGIN } }) },
  updatePluginSettings: {
    ...json("updatePluginSettings", {
      params: { id: PLUGIN },
      body: { values: { greeting: "Hi" } },
      baseRevision: 0,
    }),
  },
  invokePluginCommand: {
    ...json("invokePluginCommand", {
      params: { id: PLUGIN, commandId: COMMAND },
      body: { selection: [file], layout: "dual", pointer: "fine" },
    }),
  },
  submitPluginForm: {
    ...json("submitPluginForm", { params: { id: PLUGIN, formId: "form-1" }, body: { values: {} } }),
  },
  computePluginColumn: {
    ...json("computePluginColumn", {
      params: { id: PLUGIN, columnId: `${PLUGIN}.size` },
      body: { paths: [file] },
    }),
  },
  cancelPluginForm: { ...json("cancelPluginForm", { params: { id: PLUGIN, formId: "form-1" } }) },
  pluginAsset: {
    request: { params: { id: PLUGIN, version: "1.0.0", "*": "ui/index.html" } },
    run: ({ api }, request) =>
      stream(api.prepare("pluginAsset", request, META), (input) => api.streams.pluginAsset(input)),
  },
  pluginFileUrl: { ...json("pluginFileUrl", { params: { id: PLUGIN }, query: { path: fileText } }) },
  capabilityContent: {
    request: { query: { token: capabilityToken } },
    run: ({ api }, request) =>
      stream(api.prepare("capabilityContent", request, META), (input) =>
        api.streams.capabilityContent(input)(whole),
      ),
  },
  fileHints: {
    ...json("fileHints", { body: { items: [{ path: file, probe: true, rendition: true }], edge: 128 } }),
  },
  renditionContent: {
    request: { query: { token: renditionToken } },
    run: ({ api }, request) =>
      stream(api.prepare("renditionContent", request, META), (input) =>
        api.streams.renditionContent(input, () => true),
      ),
  },
  getRestartState: { ...json("getRestartState") },
  requestRestart: { ...json("requestRestart", { body: { mode: "afterJobs" } }) },
  cancelRestart: { ...json("cancelRestart") },
};
