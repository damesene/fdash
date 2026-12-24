import {
  type Clock,
  type ConflictAnswer,
  createUseCases,
  type RootRegistry,
  RootResolver,
  type VfsProvider,
} from "@fdash-app/application";
import {
  FixedAccessPolicy,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  jobTestDeps,
} from "@fdash-app/application/testing";
import type { WorkerToSupervisor } from "@fdash-app/contracts";
import { intendedStepFromDto, stepFromDto } from "@fdash-app/core-api/wire";
import {
  type ConflictPolicy,
  type ConflictResolution,
  createPlan,
  createPlanJob,
  domainError,
  type IntendedStep,
  isPartialFileFor,
  type JobId,
  type JobStep,
  type Operation,
  OWNER_IDENTITY,
  type Plan,
  type PlanId,
  type RecordedOutcome,
  type StepRef,
  unwrap,
  type VfsPath,
} from "@fdash-app/domain";
import { executePlan } from "../executor/plan-executor.ts";
import type { ExecutionOutcome } from "../executor/types.ts";
import { StepReports } from "../step-reports.ts";

export interface KillableEnv {
  readonly clock: Clock;
  readonly roots: RootRegistry;
  readonly all: readonly VfsProvider[];
}

/** Where the worker is killed: around its `at`-th change of a file or folder (from 1). */
export interface Kill {
  readonly at: number;
  readonly when: "before" | "after";
}

/** A kill before and one after each of `changes`. */
export function killsOf(changes: number): readonly Kill[] {
  return Array.from({ length: changes }, (_, index) => index + 1).flatMap((at) => [
    { at, when: "before" as const },
    { at, when: "after" as const },
  ]);
}

const CHANGES = ["mkdir", "write", "symlink", "rename", "remove", "moveTo"] as const;
const READS = ["stat", "list", "read", "folderLineage", "sync"] as const;

class Killed extends Error {}

/**
 * One job over several workers: every worker is killed where it is told, what it left behind is
 * cleaned up as the server does, and the next one gets what the store holds by then. The reports go
 * through the real `StepReports`; what no answer confirmed is lost with the worker, the worst case.
 */
export class KillableJob {
  readonly #env: KillableEnv;
  #jobId = "job-1" as JobId;
  #plan: Plan;
  readonly #answer: ConflictResolution | undefined;
  readonly #stored = new Map<StepRef, JobStep | IntendedStep>();
  #attempt = 0;
  #changes = 0;
  #kill: Kill | undefined;
  #dead = false;

  constructor(
    env: KillableEnv,
    operations: Operation[],
    options: { readonly policy?: ConflictPolicy; readonly answer?: ConflictResolution } = {},
  ) {
    this.#env = env;
    this.#plan = createPlan({
      id: "plan-1" as PlanId,
      title: "Test",
      origin: { kind: "core" },
      operations,
      conflictPolicy: options.policy ?? "ask",
    });
    this.#answer = options.answer;
    for (const vfs of env.all) this.#watch(vfs);
  }

  /** Changes the last worker made (or began). */
  get changes(): number {
    return this.#changes;
  }

  /** Runs one worker; `undefined` when it was killed. */
  async run(kill?: Kill): Promise<ExecutionOutcome | undefined> {
    this.#attempt += 1;
    this.#changes = 0;
    this.#kill = kill;
    this.#dead = false;
    try {
      const outcome = await this.#execute();
      return this.#dead ? undefined : outcome;
    } catch (error) {
      if (!(error instanceof Killed)) throw error;
      return undefined;
    } finally {
      this.#dead = false;
      this.#kill = undefined;
      for (const vfs of this.#env.all) await removePartials(vfs, vfs.root, this.#jobId);
    }
  }

  /**
   * The user retries the failed job (`RetryJob`): what {@link run} runs from now on is the new job,
   * with the plan and the records the use case gives it. `nothingLeft` when the failed one did
   * everything, `refused` when its plan cannot start in the middle (a later step needs an earlier one).
   */
  async retry(): Promise<"started" | "nothingLeft" | "refused"> {
    const deps = jobTestDeps(this.#env.clock);
    const failed = createPlanJob({ id: this.#jobId, ownerId: OWNER_IDENTITY.id, plan: this.#plan, now: 1 });
    const error = domainError("WORKER_CRASHED", "Killed");
    unwrap(await deps.jobs.save({ ...failed, status: "failed", error }));
    for (const step of this.#stored.values()) {
      if ("intent" in step) unwrap(await deps.jobs.saveIntents(failed.id, [step]));
      else unwrap(await deps.jobs.saveSteps(failed.id, [step]));
    }
    const useCases = createUseCases({
      ...deps,
      roots: this.#env.roots,
      resolver: new RootResolver({ registry: this.#env.roots, clock: this.#env.clock, idleGraceMs: 1 }),
      access: new FixedAccessPolicy("allow"),
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore([]),
      userDataKeys: [],
    });
    const retried = await useCases.retryJob.execute(OWNER_IDENTITY, failed.id);
    if (!retried.ok) {
      const nothingLeft =
        retried.error.code === "VALIDATION_ERROR" && retried.error.details?.issues === undefined;
      return nothingLeft ? "nothingLeft" : "refused";
    }
    const { job } = retried.value;
    if (job.plan === undefined) throw new Error("A retry without a plan");
    this.#jobId = `${this.#jobId}-again` as JobId;
    this.#plan = job.plan;
    this.#stored.clear();
    for (const step of deps.jobs.stepsOf(job.id)) this.#stored.set(step.ref, step);
    return "started";
  }

  #execute(): Promise<ExecutionOutcome> {
    const reports = this.#reports();
    return executePlan({
      jobId: this.#jobId,
      plan: this.#plan,
      roots: this.#env.roots,
      recordedSteps: this.#recorded(),
      continues: this.#attempt > 1,
      signal: { aborted: false, addEventListener: () => undefined, removeEventListener: () => undefined },
      reporter: {
        progress: () => undefined,
        stepStarted: () => undefined,
        stepDone: (step) => reports.ended(step),
        stepsIntended: (steps) => reports.intended(steps),
        ask: async (): Promise<ConflictAnswer | undefined> => {
          reports.flush();
          return this.#answer === undefined
            ? undefined
            : { questionId: "q", resolution: this.#answer, applyToAll: false };
        },
        warn: () => undefined,
      },
      clock: this.#env.clock,
      verifyChecksum: true,
    });
  }

  #recorded(): Map<StepRef, RecordedOutcome> {
    const recorded = new Map<StepRef, RecordedOutcome>();
    for (const step of this.#stored.values()) {
      if ("intent" in step) {
        recorded.set(step.ref, { status: "started", target: step.target, intent: step.intent });
      } else if (step.status !== "failed") recorded.set(step.ref, { status: step.status });
    }
    return recorded;
  }

  #reports(): StepReports {
    let unconfirmed: WorkerToSupervisor[] = [];
    const reports = new StepReports((message) => {
      unconfirmed.push(message);
      if (message.type !== "stepsIntended") return;
      const received = unconfirmed;
      unconfirmed = [];
      queueMicrotask(() => {
        for (const one of received) this.#store(one);
        reports.recorded(message.batch);
      });
    });
    return reports;
  }

  #store(message: WorkerToSupervisor): void {
    if (message.type === "stepsDone") {
      for (const dto of message.steps) {
        const step = unwrap(stepFromDto(dto));
        if (step.status !== "failed") this.#stored.set(step.ref, step);
      }
    }
    if (message.type === "stepsIntended") {
      for (const dto of message.steps) {
        const step = unwrap(intendedStepFromDto(dto));
        this.#stored.set(step.ref, step);
      }
    }
  }

  #watch(vfs: VfsProvider): void {
    const methods = vfs as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    for (const name of READS) {
      const real = methods[name]?.bind(vfs);
      if (real === undefined) throw new Error(`No method ${name}`);
      methods[name] = async (...args) => {
        if (this.#dead) throw new Killed();
        return real(...args);
      };
    }
    for (const name of CHANGES) {
      const real = methods[name]?.bind(vfs);
      // Only the in-memory root moves items to another one itself.
      if (real === undefined && name === "moveTo") continue;
      if (real === undefined) throw new Error(`No method ${name}`);
      methods[name] = async (...args) => {
        if (this.#dead) throw new Killed();
        this.#changes += 1;
        const killed = this.#kill?.at === this.#changes;
        if (killed && this.#kill?.when === "before") return this.#die();
        const result = await real(...args);
        return killed ? this.#die() : result;
      };
    }
  }

  #die(): never {
    this.#dead = true;
    throw new Killed();
  }
}

async function removePartials(vfs: VfsProvider, dir: VfsPath, jobId: JobId): Promise<void> {
  const listed = unwrap(await vfs.list(dir));
  for (const entry of listed.entries) {
    if (entry.kind === "directory") await removePartials(vfs, entry.path, jobId);
    else if (isPartialFileFor(entry.path, jobId)) unwrap(await vfs.remove(entry.path, { recursive: false }));
  }
}

/** Every item of the roots by path, with the content of files. */
export async function treeOf(all: readonly VfsProvider[]): Promise<Record<string, string>> {
  const tree: Record<string, string> = {};
  const visit = async (vfs: VfsProvider, dir: VfsPath): Promise<void> => {
    for (const entry of unwrap(await vfs.list(dir)).entries) {
      tree[entry.path.toString()] =
        entry.kind === "file" ? `file ${await textOf(vfs, entry.path)}` : entry.kind;
      if (entry.kind === "directory") await visit(vfs, entry.path);
    }
  };
  for (const vfs of all) await visit(vfs, vfs.root);
  return tree;
}

async function textOf(vfs: VfsProvider, path: VfsPath): Promise<string> {
  const parts: Uint8Array[] = [];
  for await (const part of unwrap(await vfs.read(path))) parts.push(part);
  return Buffer.concat(parts).toString("utf8");
}
