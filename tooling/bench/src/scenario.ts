import { join } from "node:path";
import type { VfsPathDto } from "@fdash-app/contracts";
import type { ApiClient } from "./api-client.ts";
import type { BenchRoot } from "./core-target.ts";
import type { EventStream } from "./event-stream.ts";
import type { Sizes } from "./options.ts";

/** What every scenario gets: the core's API and events, the two roots and the sizes of this run. */
export interface BenchContext {
  readonly api: ApiClient;
  readonly events: EventStream;
  /** `a` holds the fixtures; `b` is a second root on the same disk, for moves across roots. */
  readonly roots: { readonly a: BenchRoot; readonly b: BenchRoot };
  readonly sizes: Sizes;
  /** Random bytes that fixtures and uploads repeat. */
  readonly pattern: Buffer;
  /** Where a core the suite started keeps compiled plugins: emptied, the next start of a plugin is a first one. */
  readonly compiledPlugins: string | undefined;
  /** Longest wait for one job. */
  readonly jobTimeoutMs: number;
  /**
   * Records what the core answered in this repetition, without times and ids: every repetition and
   * every core must answer the same (`answers.ts`). Called after the timed part.
   */
  answer(value: unknown): void;
}

/** Metric values of one repetition, by metric name. */
export type RepetitionValues = Readonly<Record<string, number>>;

/**
 * One benchmark scenario. Only `run` is timed (it measures itself and answers its metrics); the
 * hooks around it prepare and clean up data on disk, untimed.
 */
export interface Scenario {
  readonly id: string;
  readonly title: string;
  /** Moves gigabytes or starts hundreds of jobs: fewer repetitions (`Repeats.heavyRepetitions`). */
  readonly heavy?: boolean;
  /**
   * A role its result must show. With the tiny data of a smoke run the process may live and end
   * between two samples; the repetition is then run again (`Repeats.unseenRetries`).
   */
  readonly mustSee?: string;
  /** Unit of every metric `run` answers. */
  readonly units: Readonly<Record<string, string>>;
  parameters(sizes: Sizes): Readonly<Record<string, string | number>>;
  /** Why this core cannot run the scenario, or `undefined` when it can. */
  unsupported?(context: BenchContext): Promise<string | undefined>;
  /** Once, before the first repetition. */
  prepare?(context: BenchContext): Promise<void>;
  /** Before each repetition. */
  before?(context: BenchContext, repetition: number): Promise<void>;
  run(context: BenchContext, repetition: number): Promise<RepetitionValues>;
  /** After each repetition, untimed: throws unless the operation did what was asked, on disk too. */
  check?(context: BenchContext, repetition: number): Promise<void>;
  /** After each repetition. */
  after?(context: BenchContext, repetition: number): Promise<void>;
  /** Once, after the last repetition (also after a failure). */
  cleanup?(context: BenchContext): Promise<void>;
}

/** A path in a root, in the wire form of the contracts. */
export function vfsPath(root: BenchRoot, ...segments: string[]): VfsPathDto {
  return { rootId: root.id, segments };
}

/** The folder on disk of a path in a root. */
export function diskPath(root: BenchRoot, ...segments: string[]): string {
  return join(root.dir, ...segments);
}

/** Fixture names in root `a`. */
export const FIXTURES = {
  listSmall: "list-small",
  listLarge: "list-large",
  smallFiles: "small-files",
  bigCopy: "big-copy.bin",
  bigRead: "big-read.bin",
  jobSources: "job-sources",
  photos: "photos",
  tiny: "tiny.png",
  listedZip: "listed.zip",
  packSource: "pack-source",
  packedZip: "packed.zip",
  unpacked: "packed",
  work: "work",
} as const;

type PlanRoute = "transferPlan" | "deletePlan" | "renamePlan";

export interface PlanTiming {
  /** From the plan request to the plan's answer. */
  readonly planMs: number;
  /** From the plan request to the job's final `job.updated` event. */
  readonly totalMs: number;
}

/** Asks the core for a plan, submits it as a job and waits on the event stream until it succeeded. */
export async function runPlanJob(
  context: BenchContext,
  route: PlanRoute,
  body: unknown,
): Promise<PlanTiming> {
  const started = performance.now();
  const plan = await context.api.call(route, { body });
  const planMs = performance.now() - started;
  const job = await context.api.call("submitJob", { body: { planId: plan.id } });
  await context.events.waitForJob(job.id, context.jobTimeoutMs);
  const totalMs = performance.now() - started;
  context.answer(plan.operations.map(({ type }) => type));
  return { planMs, totalMs };
}
