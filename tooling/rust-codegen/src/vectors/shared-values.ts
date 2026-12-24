import * as contracts from "@fdash-app/contracts";
import type { GeneratedFile } from "../generate.ts";
import { callsFile, callsOf } from "./lines.ts";

/** Lists and limits of the contracts that the domain has for itself, because it knows no contract. */
const SHARED = {
  errorCodes: contracts.ERROR_CODES,
  conflictPolicies: contracts.ConflictPolicySchema.options,
  conflictResolutions: contracts.ConflictResolutionSchema.options,
  jobStatuses: contracts.JobStatusSchema.options,
  pluginStatuses: contracts.PluginStatusSchema.options,
  renditionFormats: contracts.pluginRuntime.RasterFormatSchema.options,
  maxLabelNames: contracts.MAX_JOB_LABEL_NAMES,
  maxPlanSources: contracts.MAX_PLAN_SOURCES,
};

/** Each shared value under its name. */
export const sharedValues = (): GeneratedFile =>
  callsFile(
    "rust/vectors/shared-values.jsonl",
    Object.entries(SHARED).map(([name, value]) => callsOf(name, [null], () => value)),
  );
