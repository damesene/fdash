export type { Brand } from "./brand.ts";
export { CONFLICT_POLICIES, type ConflictPolicy, type ConflictResolution, numberedName } from "./conflict.ts";
export type { DirectoryListing, Entry, EntryKind, UnsupportedEntry } from "./entry.ts";
export { type EntryName, isHiddenName, parseEntryName, splitExtension } from "./entry-name.ts";
export {
  DOMAIN_ERROR_CODES,
  type DomainError,
  type DomainErrorCode,
  domainError,
  type ErrorDetails,
  isDomainErrorCode,
} from "./errors.ts";
export { OWNER_IDENTITY, OWNER_USER_ID, type UserIdentity } from "./identity.ts";
export {
  type JobId,
  type PlanId,
  type ProviderId,
  parseConfiguredRootId,
  parseJobId,
  parsePlanId,
  parseProviderId,
  parseUserId,
  type RootId,
  type UserId,
} from "./ids.ts";
export {
  INITIAL_PROGRESS,
  JOB_STATUSES,
  type Job,
  type JobDraft,
  type JobKind,
  type JobProgress,
  type JobResult,
  type JobStatus,
  type JobTask,
} from "./job.ts";
export { addToDraft, consumeCutDraft, createDraftJob, createPlanJob } from "./job-factory.ts";
export {
  canTransition,
  isActive,
  isTerminal,
  JOB_TRANSITIONS,
  type TransitionOptions,
  transitionJob,
} from "./job-state-machine.ts";
export { type JobStep, type JobStepStatus, type StepRef, stepRef } from "./job-step.ts";
export {
  configuredRootOf,
  isMountRootId,
  type MountSpec,
  mountChain,
  mountDepth,
  mountRootId,
  mountSpecOf,
  parseRootId,
  pathLineage,
} from "./mount.ts";
export {
  type JsonValue,
  type Operation,
  type OperationType,
  operationSources,
  operationTargets,
  operationWrites,
} from "./operation.ts";
export { isPartialFileFor, partialFileName } from "./partial-file.ts";
export { pathContains, pathKey } from "./path-key.ts";
export { createPlan, excludeOperations, type Plan, type PlanInput, type PlanOrigin } from "./plan.ts";
export {
  buildCreateFolderPlan,
  buildDeletePlan,
  buildRenamePlan,
  buildTransferPlan,
  type TransferPlanInput,
} from "./plan-builder.ts";
export { type PlanIssue, type PlanValidationContext, validatePlan } from "./plan-validator.ts";
export { andThen, type Err, err, mapResult, type Ok, ok, type Result, unwrap } from "./result.ts";
export type { Root, RootCapabilities } from "./root.ts";
export { MAX_MOUNT_DEPTH, VfsPath } from "./vfs-path.ts";
