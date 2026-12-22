import type { ConflictPolicy } from "./conflict.ts";
import type { EntryName } from "./entry-name.ts";
import type { DomainError } from "./errors.ts";
import type { JobId, PlanId, UserId } from "./ids.ts";
import type { JobLabel } from "./job-label.ts";
import type { JsonValue } from "./operation.ts";
import type { Plan } from "./plan.ts";
import type { VfsPath } from "./vfs-path.ts";

/**
 * `plan` runs a plan in a worker, `pluginTask` a plugin task in a sandbox, `upload` files the browser
 * streams to the server, which writes them itself (ADR-0029): it takes no worker lane. `download`
 * packs items with a plugin operation in a worker and streams the file to the browser (ADR-0033).
 */
export type JobKind = "plan" | "pluginTask" | "upload" | "download";

export type JobStatus =
  /** Not started: a clipboard copy or cut, or a plugin's plan template; no target yet. */
  | "draft"
  | "queued"
  | "running"
  /** A question (for example a conflict) waits for the user. */
  | "waitingInput"
  | "cancelling"
  | "succeeded"
  | "failed"
  | "cancelled"
  /** The server stopped while the job was active; it can be resumed or discarded. */
  | "interrupted";

export const JOB_STATUSES: readonly JobStatus[] = [
  "draft",
  "queued",
  "running",
  "waitingInput",
  "cancelling",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
];

export interface JobProgress {
  readonly phase: "scanning" | "working";
  /**
   * Set while a running job holds its slot but its worker has not started yet, because the startup
   * cleanup still removes partial files of an earlier run (R-B1). Live only: never stored, and
   * dropped by every status change.
   */
  readonly waiting?: true;
  readonly bytesDone: number;
  readonly bytesTotal?: number;
  readonly itemsDone: number;
  readonly itemsTotal?: number;
  readonly currentItem?: VfsPath;
}

/** A clipboard draft (brief 11.5): Copy or Cut stored, pasted into a folder later. */
export interface TransferDraft {
  readonly kind: "transfer";
  readonly mode: "copy" | "cut";
  readonly sources: readonly VfsPath[];
}

/**
 * A plugin operation of a plan template: its inputs are fixed, its outputs are names below the
 * folder chosen at Start (no names: that folder itself).
 */
export interface TemplateOperation {
  readonly operationId: string;
  readonly input: JsonValue;
  readonly inputs: readonly VfsPath[];
  readonly declaredOutputs: readonly (readonly EntryName[])[];
}

/**
 * A job a plugin created to wait for Start (ADR-0027, owner decision 2026-12-21): Start runs it
 * as a plan of `pluginId`'s operations into the folder shown then (`plan-template.ts`).
 */
export interface PlanTemplateDraft {
  readonly kind: "planTemplate";
  readonly title: string;
  readonly pluginId: string;
  /** The plugin version that created it (for the user and the log; Start validates afresh). */
  readonly pluginVersion: string;
  readonly operations: readonly TemplateOperation[];
  readonly conflictPolicy: ConflictPolicy;
}

/** A job that has not started yet (status `draft`): what it will do once started. */
export type JobDraft = TransferDraft | PlanTemplateDraft;

/** A plugin task (M5). `input` is validated by the plugin, not by the core. */
export interface JobTask {
  readonly pluginId: string;
  readonly taskName: string;
  readonly input: unknown;
  /**
   * The plugin version the task was started with (OQ-5). After a restart a task of a removed plugin
   * cannot be resumed; one whose plugin changed version starts again from the beginning.
   */
  readonly pluginVersion: string;
}

/** What a finished job produced. */
export interface JobResult {
  /** A plan produced by a plugin task, kept in the plan store until it expires. */
  readonly planId?: PlanId;
  /** A report produced by a plugin task (stored with the job): its title and number of rows. */
  readonly report?: { readonly title?: string; readonly rows: number };
  readonly itemsSkipped?: number;
  readonly warnings?: readonly string[];
}

/** Background execution of a plan or plugin task. Times are milliseconds since the Unix epoch. */
export interface Job {
  readonly id: JobId;
  readonly kind: JobKind;
  readonly status: JobStatus;
  readonly ownerId: UserId;
  /** What the job does, as data the client renders (`job-label.ts`). */
  readonly label: JobLabel;
  readonly plan?: Plan;
  readonly draft?: JobDraft;
  readonly task?: JobTask;
  readonly progress: JobProgress;
  readonly result?: JobResult;
  readonly error?: DomainError;
  readonly createdAt: number;
  readonly startedAt?: number;
  readonly finishedAt?: number;
  /** 1 for the first run, incremented on every resume. */
  readonly attempt: number;
  /**
   * Set on an interrupted job that cannot be resumed, with an explanation for the user: its stored
   * plan or task could not be migrated to this version (D1), or what it needs is gone. It can only
   * be discarded.
   */
  readonly notResumable?: { readonly reason: string };
  /**
   * Set on a failed job the user retried: the id of the new job that runs its plan again
   * (`job-retry.ts`). The failed job stays in the history; the jobs bar shows only the retry.
   */
  readonly retriedAs?: JobId;
}

export const INITIAL_PROGRESS: JobProgress = { phase: "scanning", bytesDone: 0, itemsDone: 0 };
