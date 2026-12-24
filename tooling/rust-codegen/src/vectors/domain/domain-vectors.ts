import * as domain from "@fdash-app/domain";
import type { GeneratedFile } from "../../generate.ts";
import { type Calls, callsFile, callsOf } from "../lines.ts";
import { Random } from "../random.ts";
import { jobCalls } from "./job-calls.ts";
import { DomainMaker } from "./maker.ts";
import { nameCalls } from "./name-calls.ts";
import { pathCalls } from "./path-calls.ts";
import type { Many } from "./plain.ts";
import { planCalls } from "./plan-calls.ts";
import { pluginCalls } from "./plugin-calls.ts";
import { stepCalls } from "./step-calls.ts";
import { transferCalls } from "./transfer-calls.ts";

/** What the domain's functions answer, `count` calls of each at most. */
export function domainVectors(count: number): GeneratedFile[] {
  const many: Many = (name, make, share = 1) => {
    const maker = new DomainMaker(new Random(name));
    return Array.from({ length: count * share }, () => make(maker));
  };
  const file = (name: string, calls: readonly Calls[]) =>
    callsFile(`rust/vectors/domain/${name}.jsonl`, calls);
  return [
    file("names", nameCalls(many)),
    file("paths", pathCalls(many)),
    file("plans", planCalls(many)),
    file("jobs", jobCalls(many)),
    file("steps", stepCalls(many)),
    file("transfers", transferCalls(many)),
    file("plugins", [...pluginCalls(many), constants()]),
  ];
}

/** Lists and limits that both cores must agree on. */
const constants = () =>
  callsOf("constants", [null], () => ({
    errorCodes: domain.DOMAIN_ERROR_CODES,
    conflictPolicies: domain.CONFLICT_POLICIES,
    jobStatuses: domain.JOB_STATUSES,
    pluginStatuses: domain.PLUGIN_STATUSES,
    renditionFormats: domain.RENDITION_FORMATS,
    renditionBuckets: domain.RENDITION_BUCKETS,
    renditionLimits: domain.DEFAULT_RENDITION_LIMITS,
    initialProgress: domain.INITIAL_PROGRESS,
    owner: domain.OWNER_IDENTITY,
    limits: [
      domain.CONTENT_PROBE_BYTES,
      domain.MAX_MOUNT_DEPTH,
      domain.MAX_LABEL_NAMES,
      domain.MAX_DRAFT_SOURCES,
      domain.MAX_TEMPLATE_OPERATIONS,
      domain.MAX_UPLOAD_ITEMS,
      domain.MAX_DOWNLOAD_ITEMS,
    ],
  }));
