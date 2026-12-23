import type { ConflictPolicyDto, JobDto, PathSegmentDto, VfsPathDto } from "@fdash-app/contracts";
import type { CallOptions, ClientResult, CoreClient, FileAction } from "@fdash-app/web-core";

/** What the user filled in the dialog of an action. */
export interface ActionInput {
  readonly conflictPolicy?: ConflictPolicyDto;
  /** A new folder's or a renamed entry's name, decoded from the field (`parseEditedName`). */
  readonly name?: PathSegmentDto;
  /** Where a transfer goes when the user changed the target (already resolved to a folder). */
  readonly targetDir?: VfsPathDto;
}

export type DialogAction = Exclude<FileAction, { readonly kind: "upload" }>;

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
    await client.discardPlan({ params: { id: plan.value.id } });
    return ABANDONED;
  }
  const job = await client.submitJob({ body: { planId: plan.value.id } }, options);
  if (!job.ok) await client.discardPlan({ params: { id: plan.value.id } });
  return job;
}

/** The result of an action the user gave up on before it was submitted. */
const ABANDONED = { ok: false, error: { kind: "network", message: "Abandoned by the user" } } as const;

function preparePlan(client: CoreClient, action: DialogAction, input: ActionInput, options: CallOptions) {
  switch (action.kind) {
    case "transfer":
      return client.transferPlan(
        {
          body: {
            kind: action.mode,
            sources: action.items.map((item) => item.path),
            targetDir: input.targetDir ?? action.targetDir,
            conflictPolicy: input.conflictPolicy ?? "ask",
          },
        },
        options,
      );
    case "mkdir":
      return client.mkdirPlan({ body: { parent: action.parent, name: input.name ?? "" } }, options);
    case "rename":
      return client.renamePlan({ body: { path: action.item.path, newName: input.name ?? "" } }, options);
    case "delete":
      return client.deletePlan({ body: { paths: action.items.map((item) => item.path) } }, options);
  }
}
