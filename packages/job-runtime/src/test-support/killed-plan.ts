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
  type JobId,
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
  /** Reads what {@link treeOf} answers another way, for real folders without their providers. */
  readonly tree?: () => Record<string, string>;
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
  /** Holds what the workers recorded, and carries out retries. */
  readonly #deps: ReturnType<typeof jobTestDeps>;
  #attempt = 0;
  /** Temporary files the worker announced. */
  #partials: VfsPath[] = [];
  #changes = 0;
  #kill: Kill | undefined;
  /** The change right before which the user cancels, and what tells the worker of it. */
  #cancelAt: number | undefined;
  #cancel: () => void = () => undefined;
  #dead = false;

  constructor(
    env: KillableEnv,
    operations: Operation[],
    options: { readonly policy?: ConflictPolicy; readonly answer?: ConflictResolution } = {},
  ) {
    this.#env = env;
    this.#deps = jobTestDeps(env.clock);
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

  /**
   * Runs one worker; `undefined` when it was killed. `cancelAt`: the job is cancelled right before that
   * change (by the user, or by a server that restarts).
   */
  async run(kill?: Kill, cancelAt?: number): Promise<ExecutionOutcome | undefined> {
    this.#attempt += 1;
    this.#changes = 0;
    this.#kill = kill;
    this.#cancelAt = cancelAt;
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
      await this.#removePartials();
    }
  }

  /**
   * The user retries the failed job (`RetryJob`): what {@link run} runs from now on is the new job,
   * with the plan and the records the use case gives it. `nothingLeft` when the failed one did
   * everything, `refused` when its plan cannot start in the middle (a later step needs an earlier one).
   */
  async retry(): Promise<"started" | "nothingLeft" | "refused"> {
    const deps = this.#deps;
    const failed = createPlanJob({ id: this.#jobId, ownerId: OWNER_IDENTITY.id, plan: this.#plan, now: 1 });
    const error = domainError("WORKER_CRASHED", "Killed");
    unwrap(await deps.jobs.save({ ...failed, status: "failed", error }));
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
    this.#jobId = job.id;
    this.#plan = job.plan;
    return "started";
  }

  async #execute(): Promise<ExecutionOutcome> {
    const { reports, arrive } = this.#reports();
    const signal = {
      aborted: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    this.#cancel = () => {
      signal.aborted = true;
      reports.cancel();
    };
    const outcome = await executePlan({
      jobId: this.#jobId,
      plan: this.#plan,
      roots: this.#env.roots,
      recordedSteps: await this.#recorded(),
      continues: this.#attempt > 1,
      signal,
      reporter: {
        progress: () => undefined,
        stepStarted: (_ref, _current, partial) => {
          if (partial !== undefined) this.#partials.push(partial);
        },
        stepDone: (step) => reports.ended(step),
        stepsIntended: (steps, options) => reports.intended(steps, options),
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
    // A worker that ends by itself still tells everything.
    reports.flush();
    await arrive();
    return outcome;
  }

  async #recorded(): Promise<Map<StepRef, RecordedOutcome>> {
    const { steps } = unwrap(await this.#deps.jobs.recordedSteps(this.#jobId, { limit: 1_000_000 }));
    return new Map(steps.map((step) => [step.ref, step]));
  }

  #reports(): { readonly reports: StepReports; readonly arrive: () => Promise<void> } {
    let unconfirmed: WorkerToSupervisor[] = [];
    const arrive = async () => {
      const received = unconfirmed;
      unconfirmed = [];
      for (const one of received) await this.#store(one);
    };
    const reports = new StepReports((message) => {
      unconfirmed.push(message);
      if (message.type !== "stepsIntended") return;
      void arrive().then(() => reports.recorded(message.batch));
    });
    return { reports, arrive };
  }

  async #store(message: WorkerToSupervisor): Promise<void> {
    if (message.type === "stepsDone") {
      const steps = message.steps.map((dto) => unwrap(stepFromDto(dto)));
      unwrap(await this.#deps.jobs.saveSteps(this.#jobId, steps));
    }
    if (message.type === "stepsIntended") {
      const steps = message.steps.map((dto) => unwrap(intendedStepFromDto(dto)));
      unwrap(await this.#deps.jobs.saveIntents(this.#jobId, steps));
    }
  }

  /** As the server does when a worker ended: only what was announced, so nothing else may be left. */
  async #removePartials(): Promise<void> {
    const partials = this.#partials;
    this.#partials = [];
    // The server's own removals are no changes of the worker.
    const changes = this.#changes;
    for (const partial of partials) {
      const vfs = this.#env.all.find(({ root }) => root.rootId === partial.rootId);
      const removed = await vfs?.remove(partial, { recursive: false });
      if (removed?.ok === false && removed.error.code !== "NOT_FOUND") throw new Error(removed.error.message);
    }
    this.#changes = changes;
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
        if (this.#cancelAt === this.#changes) this.#cancel();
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

/** What the roots of `env` hold. */
export async function filesOf(env: KillableEnv): Promise<Record<string, string>> {
  return env.tree?.() ?? treeOf(env.all);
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
