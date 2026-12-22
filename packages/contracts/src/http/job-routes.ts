import { z } from "zod";
import { IdSchema } from "../common.ts";
import {
  AddToDraftRequestSchema,
  ClearFinishedJobsResponseSchema,
  CreateDownloadRequestSchema,
  CreateDraftRequestSchema,
  CreateUploadRequestSchema,
  CreateUploadResponseSchema,
  JobAnswerSchema,
  JobReportSchema,
  JobSchema,
  JobStatusSchema,
  PasteDraftRequestSchema,
  StartDraftRequestSchema,
  SubmitJobRequestSchema,
  UploadFileResponseSchema,
} from "../jobs.ts";
import {
  CreateFolderPlanRequestSchema,
  CreateFoldersPlanRequestSchema,
  DeletePlanRequestSchema,
  PlanSchema,
  RenamePlanRequestSchema,
  TransferPlanRequestSchema,
} from "../plans.ts";
import { IdParams, LARGE_BODY_LIMIT_BYTES, type RouteContract } from "./route.ts";

/**
 * Comma-separated job statuses, for example `?status=running,queued`. A plain pattern, not a
 * transform, so the contract converts to JSON Schema; the server splits it.
 */
const StatusListSchema = z
  .string()
  .regex(
    new RegExp(`^(?:${JobStatusSchema.options.join("|")})(?:,(?:${JobStatusSchema.options.join("|")}))*$`),
  );

/** Plans, jobs and clipboard drafts (part of `routes`). */
export const jobRoutes = {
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
  foldersPlan: {
    method: "POST",
    path: "/plans/folders",
    body: CreateFoldersPlanRequestSchema,
    response: PlanSchema,
    mutating: true,
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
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
  /** Start on any job waiting for it (ADR-0027, API 1.2): a clipboard draft or a plan template. */
  startDraft: {
    method: "POST",
    path: "/jobs/drafts/:id/start",
    params: IdParams,
    body: StartDraftRequestSchema,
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
  /** The report a plugin task produced (`result.report`); `NOT_FOUND` when it has none. */
  getJobReport: {
    method: "GET",
    path: "/jobs/:id/report",
    params: IdParams,
    response: JobReportSchema,
    mutating: false,
  },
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
  /**
   * Runs a failed job's plan again as a new job (API 1.1); the failed job stays, marked
   * `retriedAs`. A repeat answers the retry created first.
   */
  retryJob: {
    method: "POST",
    path: "/jobs/:id/retry",
    params: IdParams,
    response: JobSchema,
    mutating: true,
  },
  discardJob: { method: "DELETE", path: "/jobs/:id", params: IdParams, response: null, mutating: true },
  /**
   * "Clear finished" (API 1.3): removes the user's done and cancelled jobs from the history;
   * failed, interrupted and unfinished jobs stay. Answers how many went; a repeat removes nothing.
   */
  clearFinishedJobs: {
    method: "POST",
    path: "/jobs/clear-finished",
    response: ClearFinishedJobsResponseSchema,
    mutating: true,
  },
  /**
   * Starts an upload as one job (API 2.2, ADR-0029): checks the names, creates the folders and
   * answers the job, or the files whose names exist (policy `ask`).
   */
  createUploadJob: {
    method: "POST",
    path: "/jobs/upload",
    body: CreateUploadRequestSchema,
    response: CreateUploadResponseSchema,
    mutating: true,
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
  },
  /**
   * Streams file `index` of an upload job (API 2.2); the body is the raw bytes. Files go in order,
   * one at a time; a file received already is answered again without writing (idempotent by
   * index). Cancelling the job stops it.
   */
  sendUploadFile: {
    method: "PUT",
    path: "/jobs/:id/files/:index",
    params: z.object({ id: IdSchema, index: z.string().regex(/^(0|[1-9][0-9]{0,8})$/) }),
    response: UploadFileResponseSchema,
    mutating: true,
    streaming: "request",
  },
  /**
   * Creates a download job (API 4.3, ADR-0033): packs the sources with a plugin operation of the
   * `download` role. Nothing runs until the browser fetches `GET /jobs/:id/download`.
   */
  createDownloadJob: {
    method: "POST",
    path: "/jobs/download",
    body: CreateDownloadRequestSchema,
    response: JobSchema,
    mutating: true,
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
  },
  /**
   * The download job's file (API 4.3): starts the job and streams the plugin's output as an
   * attachment. Only once per job; the browser closing it early cancels the job.
   */
  downloadJob: {
    method: "GET",
    path: "/jobs/:id/download",
    params: IdParams,
    response: null,
    mutating: false,
    streaming: "response",
  },
  // Controlled restart (brief 8.4). Used from M5, when plugin changes need it.
} as const satisfies Record<string, RouteContract>;
