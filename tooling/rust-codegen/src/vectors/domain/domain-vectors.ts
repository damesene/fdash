import * as domain from "@fdash-app/domain";
import type { GeneratedFile } from "../../generate.ts";
import { type Calls, callsFile, callsOf } from "../lines.ts";
import { Random } from "../random.ts";
import { jobEdges, nameEdges, pathEdges, pluginEdges, transferEdges } from "./edge-calls.ts";
import { jobCalls } from "./job-calls.ts";
import { DomainMaker } from "./maker.ts";
import { nameCalls } from "./name-calls.ts";
import { pathCalls } from "./path-calls.ts";
import type { Many } from "./plain.ts";
import { planCalls } from "./plan-calls.ts";
import { pluginCalls } from "./plugin-calls.ts";
import { stepCalls } from "./step-calls.ts";
import { transferCalls } from "./transfer-calls.ts";

/**
 * What the domain's functions answer, `count` calls of each at most. The committed ones have no `seed`;
 * another makes others.
 */
export function domainVectors(count: number, seed = ""): GeneratedFile[] {
  const many: Many = (name, make, share = 1) => {
    const maker = new DomainMaker(new Random(`${name}${seed}`));
    return Array.from({ length: count * share }, () => make(maker));
  };
  const file = (name: string, calls: readonly Calls[]) =>
    callsFile(`rust/vectors/domain/${name}.jsonl`, calls);
  return [
    file("names", [...nameCalls(many), ...nameEdges(many)]),
    file("paths", [...pathCalls(many), ...pathEdges()]),
    file("plans", planCalls(many)),
    file("jobs", [...jobCalls(many), ...jobEdges(many)]),
    file("steps", stepCalls(many)),
    file("transfers", [...transferCalls(many), ...transferEdges(many)]),
    file("plugins", [...pluginCalls(many), ...pluginEdges(), constants()]),
  ];
}

/** Values that the contracts do not have; the others are in `shared-values.ts`. */
const constants = () =>
  callsOf("constants", [null], () => ({
    renditionBuckets: domain.RENDITION_BUCKETS,
    renditionLimits: domain.DEFAULT_RENDITION_LIMITS,
    initialProgress: domain.INITIAL_PROGRESS,
    owner: domain.OWNER_IDENTITY,
    contentProbeBytes: domain.CONTENT_PROBE_BYTES,
    maxMountDepth: domain.MAX_MOUNT_DEPTH,
  }));
