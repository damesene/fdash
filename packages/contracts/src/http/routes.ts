import { z } from "zod";
import { IdSchema, ProviderIdSchema, VfsPathSchema, VfsPathTextSchema } from "../common.ts";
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
  BookmarksResponseSchema,
  SaveBookmarksRequestSchema,
  SaveTabSetRequestSchema,
  TabSetSchema,
  UserSchema,
  UserSettingsPatchSchema,
  UserSettingsResponseSchema,
} from "../settings.ts";
import { RestartRequestSchema, RestartStateSchema } from "../system.ts";
import { LARGE_BODY_LIMIT_BYTES, type RouteContract } from "./route.ts";

const IdParams = z.object({ id: IdSchema });

/**
 * Comma-separated job statuses, for example `?status=running,queued`. A plain pattern, not a
 * transform, so the contract converts to JSON Schema; the server splits it.
 */
const StatusListSchema = z
  .string()
  .regex(
    new RegExp(`^(?:${JobStatusSchema.options.join("|")})(?:,(?:${JobStatusSchema.options.join("|")}))*$`),
  );

/** `true` or `false` in a query string (the server maps it to a boolean). */
const BooleanQuerySchema = z.enum(["true", "false"]);

export const HealthResponseSchema = z.object({ status: z.literal("ok"), version: z.string() });

/**
 * Every HTTP endpoint used by milestones M1 to M4 (brief section 9), plus the restart endpoints.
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
  getSettings: { method: "GET", path: "/me/settings", response: UserSettingsResponseSchema, mutating: false },
  updateSettings: {
    method: "PATCH",
    path: "/me/settings",
    body: UserSettingsPatchSchema,
    response: UserSettingsResponseSchema,
    mutating: true,
    revision: "required",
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
    revision: "optional",
  },
  deleteTabSet: {
    method: "DELETE",
    path: "/me/tab-sets/:id",
    params: IdParams,
    response: null,
    mutating: true,
    revision: "required",
  },
  getBookmarks: {
    method: "GET",
    path: "/me/bookmarks",
    response: BookmarksResponseSchema,
    mutating: false,
  },
  saveBookmarks: {
    method: "PUT",
    path: "/me/bookmarks",
    body: SaveBookmarksRequestSchema,
    response: BookmarksResponseSchema,
    mutating: true,
    revision: "required",
  },

  listRoots: {
    method: "GET",
    path: "/roots",
    response: z.object({ roots: z.array(RootSchema) }),
    mutating: false,
  },
  /**
   * Providers that can open a file as a folder, best first. `onEnter`: the extension matches (and
   * the signature when declared); Enter opens the file with the first, or opens it normally when
   * empty. `openAs`: only the signature matches (a `.docx` is a zip); offered under "Open as".
   */
  listMountProviders: {
    method: "GET",
    path: "/mounts/providers",
    query: z.object({ source: VfsPathTextSchema }),
    response: z.object({
      onEnter: z.array(z.object({ id: ProviderIdSchema, label: z.string() })),
      openAs: z.array(z.object({ id: ProviderIdSchema, label: z.string() })),
    }),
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
    body: z.object({ source: VfsPathSchema, providerId: ProviderIdSchema.optional() }),
    response: z.object({ root: RootSchema }),
    mutating: true,
  },
  /**
   * The root a path is in, also a mount (opened on demand, e.g. for a tab restored after a restart).
   * `path` is the text form of any path in it.
   */
  getRoot: {
    method: "GET",
    path: "/root",
    query: z.object({ path: VfsPathTextSchema }),
    response: RootSchema,
    mutating: false,
  },
  listDirectory: {
    method: "GET",
    path: "/fs/list",
    query: z.object({
      path: VfsPathTextSchema,
      hidden: BooleanQuerySchema.optional(),
      cursor: z.string().min(1).max(4096).optional(),
      limit: z
        .string()
        .regex(/^[1-9][0-9]{0,5}$/)
        .optional(),
    }),
    response: DirectoryListingSchema,
    mutating: false,
  },
  stat: {
    method: "GET",
    path: "/fs/stat",
    query: z.object({ path: VfsPathTextSchema }),
    response: EntrySchema,
    mutating: false,
  },
  /** Streams file content; the response is raw bytes, not JSON. Supports `Range`. */
  content: {
    method: "GET",
    path: "/fs/content",
    query: z.object({
      path: VfsPathTextSchema,
      disposition: z.enum(["inline", "attachment"]).optional(),
    }),
    response: null,
    mutating: false,
    streaming: "response",
  },
  /** Streamed upload; the body is raw bytes. */
  upload: {
    method: "PUT",
    path: "/fs/upload",
    query: z.object({
      dir: VfsPathTextSchema,
      /** The new file's name: one segment in canonical text form (`encodeSegment`), sent through `encodeQuery`. */
      name: z.string().min(1).max(16_384),
      conflict: z.enum(["fail", "overwrite", "rename"]).optional(),
    }),
    response: EntrySchema,
    mutating: true,
    streaming: "request",
  },

  transferPlan: {
    method: "POST",
    path: "/plans/transfer",
    body: TransferPlanRequestSchema,
    response: PlanSchema,
    mutating: true,
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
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
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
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
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
  },
  addToDraft: {
    method: "POST",
    path: "/jobs/drafts/:id/add",
    params: IdParams,
    body: AddToDraftRequestSchema,
    response: JobSchema,
    mutating: true,
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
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
