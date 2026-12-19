import { z } from "zod";
import { IdSchema, ProviderIdSchema, RootIdSchema, VfsPathStringSchema } from "../common.ts";
import { DirectoryListingSchema, EntrySchema, RootSchema } from "../entries.ts";
import {
  AddToDraftRequestSchema,
  CreateDraftRequestSchema,
  JobAnswerSchema,
  JobSchema,
  JobStatusSchema,
  PasteDraftRequestSchema,
  SubmitJobRequestSchema,
} from "../jobs.ts";
import {
  CreateFolderPlanRequestSchema,
  DeletePlanRequestSchema,
  PlanSchema,
  RenamePlanRequestSchema,
  TransferPlanRequestSchema,
} from "../plans.ts";
import {
  SaveTabSetRequestSchema,
  TabSetSchema,
  UserSchema,
  UserSettingsPatchSchema,
  UserSettingsSchema,
} from "../settings.ts";
import { RestartRequestSchema, RestartStateSchema } from "../system.ts";
import type { RouteContract } from "./route.ts";

const IdParams = z.object({ id: IdSchema });

/** Comma-separated job statuses, for example `?status=running,queued`. */
const StatusListSchema = z
  .string()
  .transform((value) => value.split(",").filter((part) => part.length > 0))
  .pipe(z.array(JobStatusSchema));

export const HealthResponseSchema = z.object({ status: z.literal("ok"), version: z.string() });

/**
 * Every HTTP endpoint used by milestones M1 to M3 (brief section 9), plus the restart endpoints.
 * Plugin endpoints are added in M5 (drafts in `plugins/`). Server and web client both import this table: there is no code generation.
 */
export const routes = {
  health: {
    method: "GET",
    path: "/health",
    response: HealthResponseSchema,
    mutating: false,
    identity: "none",
  },

  me: { method: "GET", path: "/me", response: UserSchema, mutating: false },
  getSettings: { method: "GET", path: "/me/settings", response: UserSettingsSchema, mutating: false },
  updateSettings: {
    method: "PATCH",
    path: "/me/settings",
    body: UserSettingsPatchSchema,
    response: UserSettingsSchema,
    mutating: true,
  },
  listTabSets: {
    method: "GET",
    path: "/me/tab-sets",
    response: z.object({ tabSets: z.array(TabSetSchema) }),
    mutating: false,
  },
  saveTabSet: {
    method: "PUT",
    path: "/me/tab-sets/:id",
    params: IdParams,
    body: SaveTabSetRequestSchema,
    response: TabSetSchema,
    mutating: true,
  },
  deleteTabSet: {
    method: "DELETE",
    path: "/me/tab-sets/:id",
    params: IdParams,
    response: null,
    mutating: true,
  },

  listRoots: {
    method: "GET",
    path: "/roots",
    response: z.object({ roots: z.array(RootSchema) }),
    mutating: false,
  },
  /**
   * Providers that can open a file as a folder (by extension and signature), best first. Empty
   * when none can; the UI then opens the file normally.
   */
  listMountProviders: {
    method: "GET",
    path: "/mounts/providers",
    query: z.object({ source: VfsPathStringSchema }),
    response: z.object({ providers: z.array(z.object({ id: ProviderIdSchema, label: z.string() })) }),
    mutating: false,
  },
  /**
   * Opens a file as a folder (Enter on an archive). Without `providerId` the best match is used.
   * The mount stays open while a tab reports it in `mounts.inUse`. Errors: `UNSUPPORTED` when no
   * provider can open it, `NOT_FOUND`, `PLUGIN_ERROR`.
   */
  openMount: {
    method: "POST",
    path: "/mounts",
    body: z.object({ source: VfsPathStringSchema, providerId: ProviderIdSchema.optional() }),
    response: z.object({ root: RootSchema }),
    mutating: true,
  },
  /** Any root by id, also a mounted one (opened on demand, e.g. for a tab restored after a restart). */
  getRoot: {
    method: "GET",
    path: "/root",
    query: z.object({ id: RootIdSchema }),
    response: RootSchema,
    mutating: false,
  },
  listDirectory: {
    method: "GET",
    path: "/fs/list",
    query: z.object({ path: VfsPathStringSchema, hidden: z.stringbool().default(false) }),
    response: DirectoryListingSchema,
    mutating: false,
  },
  stat: {
    method: "GET",
    path: "/fs/stat",
    query: z.object({ path: VfsPathStringSchema }),
    response: EntrySchema,
    mutating: false,
  },
  /** Streams file content; the response is raw bytes, not JSON. Supports `Range`. */
  content: {
    method: "GET",
    path: "/fs/content",
    query: z.object({
      path: VfsPathStringSchema,
      disposition: z.enum(["inline", "attachment"]).default("inline"),
    }),
    response: null,
    mutating: false,
  },
  /** Streamed upload; the body is raw bytes. */
  upload: {
    method: "PUT",
    path: "/fs/upload",
    query: z.object({
      dir: VfsPathStringSchema,
      name: z.string().min(1),
      conflict: z.enum(["fail", "overwrite", "rename"]).default("fail"),
    }),
    response: EntrySchema,
    mutating: true,
  },

  transferPlan: {
    method: "POST",
    path: "/plans/transfer",
    body: TransferPlanRequestSchema,
    response: PlanSchema,
    mutating: true,
  },
  mkdirPlan: {
    method: "POST",
    path: "/plans/mkdir",
    body: CreateFolderPlanRequestSchema,
    response: PlanSchema,
    mutating: true,
  },
  renamePlan: {
    method: "POST",
    path: "/plans/rename",
    body: RenamePlanRequestSchema,
    response: PlanSchema,
    mutating: true,
  },
  deletePlan: {
    method: "POST",
    path: "/plans/delete",
    body: DeletePlanRequestSchema,
    response: PlanSchema,
    mutating: true,
  },
  getPlan: { method: "GET", path: "/plans/:id", params: IdParams, response: PlanSchema, mutating: false },
  discardPlan: { method: "DELETE", path: "/plans/:id", params: IdParams, response: null, mutating: true },

  submitJob: {
    method: "POST",
    path: "/jobs",
    body: SubmitJobRequestSchema,
    response: JobSchema,
    mutating: true,
  },
  createDraft: {
    method: "POST",
    path: "/jobs/drafts",
    body: CreateDraftRequestSchema,
    response: JobSchema,
    mutating: true,
  },
  addToDraft: {
    method: "POST",
    path: "/jobs/drafts/:id/add",
    params: IdParams,
    body: AddToDraftRequestSchema,
    response: JobSchema,
    mutating: true,
  },
  pasteDraft: {
    method: "POST",
    path: "/jobs/drafts/:id/paste",
    params: IdParams,
    body: PasteDraftRequestSchema,
    response: JobSchema,
    mutating: true,
  },
  listJobs: {
    method: "GET",
    path: "/jobs",
    query: z.object({ status: StatusListSchema.optional() }),
    response: z.object({ jobs: z.array(JobSchema) }),
    mutating: false,
  },
  getJob: { method: "GET", path: "/jobs/:id", params: IdParams, response: JobSchema, mutating: false },
  cancelJob: {
    method: "POST",
    path: "/jobs/:id/cancel",
    params: IdParams,
    response: JobSchema,
    mutating: true,
  },
  answerJob: {
    method: "POST",
    path: "/jobs/:id/answer",
    params: IdParams,
    body: JobAnswerSchema,
    response: JobSchema,
    mutating: true,
  },
  resumeJob: {
    method: "POST",
    path: "/jobs/:id/resume",
    params: IdParams,
    response: JobSchema,
    mutating: true,
  },
  discardJob: { method: "DELETE", path: "/jobs/:id", params: IdParams, response: null, mutating: true },
  // Controlled restart (brief 8.4). Used from M5, when plugin changes need it.
  getRestartState: { method: "GET", path: "/system/restart", response: RestartStateSchema, mutating: false },
  requestRestart: {
    method: "POST",
    path: "/system/restart",
    body: RestartRequestSchema,
    response: RestartStateSchema,
    mutating: true,
  },
  cancelRestart: { method: "DELETE", path: "/system/restart", response: RestartStateSchema, mutating: true },
} as const satisfies Record<string, RouteContract>;

export type Routes = typeof routes;
export type RouteName = keyof Routes;
