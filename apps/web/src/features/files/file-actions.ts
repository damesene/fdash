import {
  type ConflictPolicyDto,
  formatPathText,
  type JobDto,
  type PathSegmentDto,
  type VfsPathDto,
} from "@fdash/contracts";
import type {
  ActionItem,
  CallOptions,
  ClientResult,
  CoreClient,
  CoreClientError,
  FileAction,
  UploadFile,
} from "@fdash/web-core";

/** What the user filled in the dialog of an action. */
export interface ActionInput {
  readonly conflictPolicy?: ConflictPolicyDto;
  /** A new folder's or a renamed entry's name, decoded from the field (`parseEditedName`). */
  readonly name?: PathSegmentDto;
  /** Where a transfer goes when the user changed the target (already resolved to a folder). */
  readonly targetDir?: VfsPathDto;
  /** What a drop does: the button chosen in the action dialog. */
  readonly mode?: "copy" | "move";
}

/**
 * Items dropped on a tab or the other panel (brief 11.5 "drag to tab"): the action dialog asks
 * "Copy here" or "Move here"; moving is offered only when the items may leave their folder.
 */
export interface DropAction {
  readonly kind: "drop";
  readonly items: readonly ActionItem[];
  readonly targetDir: VfsPathDto;
  readonly canMove: boolean;
}

export type DialogAction = Exclude<FileAction, { readonly kind: "upload" }> | DropAction;

/**
 * Prepares the plan of an action on the core and submits it as a job (brief 9: plan, then execute).
 * A plan whose submission fails is discarded, so it does not wait for its expiry. When the caller
 * gives up (`options.signal`) after the plan exists, the plan is discarded and never submitted; a
 * submission already on its way may still create the job (it is then listed with the user's jobs).
 */
export async function executeFileAction(
  client: CoreClient,
  action: DialogAction,
  input: ActionInput,
  options: CallOptions = {},
): Promise<ClientResult<JobDto>> {
  const plan = await preparePlan(client, action, input, options);
  if (!plan.ok) return plan;
  if (options.signal?.aborted === true) {
    await client.discardPlan(plan.value.id);
    return ABANDONED;
  }
  const job = await client.submitJob({ planId: plan.value.id }, options);
  if (!job.ok) await client.discardPlan(plan.value.id);
  return job;
}

/** The result of an action the user gave up on before it was submitted. */
const ABANDONED = { ok: false, error: { kind: "network", message: "Abandoned by the user" } } as const;

function preparePlan(client: CoreClient, action: DialogAction, input: ActionInput, options: CallOptions) {
  switch (action.kind) {
    case "transfer":
      return client.transferPlan(
        {
          kind: action.mode,
          sources: action.items.map((item) => item.path),
          targetDir: input.targetDir ?? action.targetDir,
          conflictPolicy: input.conflictPolicy ?? "ask",
        },
        options,
      );
    case "drop":
      return client.transferPlan(
        {
          kind: input.mode ?? "copy",
          sources: action.items.map((item) => item.path),
          targetDir: action.targetDir,
          conflictPolicy: input.conflictPolicy ?? "ask",
        },
        options,
      );
    case "mkdir":
      return client.mkdirPlan({ parent: action.parent, name: input.name ?? "" }, options);
    case "rename":
      return client.renamePlan({ path: action.item.path, newName: input.name ?? "" }, options);
    case "delete":
      return client.deletePlan({ paths: action.items.map((item) => item.path) }, options);
  }
}

export interface UploadOutcome {
  readonly uploaded: number;
  /** Files whose name exists already (asked about with `fail`). */
  readonly conflicts: readonly UploadFile[];
  readonly errors: readonly { readonly name: string; readonly error: CoreClientError }[];
}

/** Uploads files one after another; existing names are collected for the user to decide. */
export async function uploadFiles(
  client: CoreClient,
  dir: VfsPathDto,
  files: readonly UploadFile[],
  conflict: "fail" | "overwrite" | "rename" | "skip",
): Promise<UploadOutcome> {
  let uploaded = 0;
  const conflicts: UploadFile[] = [];
  const errors: { name: string; error: CoreClientError }[] = [];
  if (conflict === "skip") return { uploaded, conflicts, errors };
  for (const file of files) {
    const result = await client.upload(formatPathText(dir), file, conflict);
    if (result.ok) uploaded += 1;
    else if (result.error.kind === "api" && result.error.code === "ALREADY_EXISTS" && conflict === "fail") {
      conflicts.push(file);
    } else errors.push({ name: file.name, error: result.error });
  }
  return { uploaded, conflicts, errors };
}
