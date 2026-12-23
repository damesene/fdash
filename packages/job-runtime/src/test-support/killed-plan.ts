import type { ConflictAnswer, RootRegistry } from "@fdash-app/application";
import type { FakeClock, InMemoryVfs } from "@fdash-app/application/testing";
import type { WorkerToSupervisor } from "@fdash-app/contracts";
import { intendedStepFromDto, stepFromDto } from "@fdash-app/core-api/wire";
import {
  type ConflictPolicy,
  type ConflictResolution,
  createPlan,
  isPartialFileFor,
  type JobId,
  type Operation,
  type PlanId,
  type RecordedStep,
  type StepRef,
  unwrap,
  type VfsPath,
} from "@fdash-app/domain";
import { executePlan } from "../executor/plan-executor.ts";
import type { ExecutionOutcome } from "../executor/types.ts";
import { StepReports } from "../step-reports.ts";

export interface KillableEnv {
  readonly clock: FakeClock;
  readonly roots: RootRegistry;
  readonly all: readonly InMemoryVfs[];
}

/** Where the worker is killed: around its `at`-th change of a file or folder (from 1). */
export interface Kill {
  readonly at: number;
  readonly when: "before" | "after";
}

const JOB_ID = "job-1" as JobId;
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
  readonly #operations: Operation[];
  readonly #policy: ConflictPolicy;
  readonly #answer: ConflictResolution | undefined;
  readonly #stored = new Map<StepRef, RecordedStep>();
  #changes = 0;
  #kill: Kill | undefined;
  #dead = false;

  constructor(
    env: KillableEnv,
    operations: Operation[],
    options: { readonly policy?: ConflictPolicy; readonly answer?: ConflictResolution } = {},
  ) {
    this.#env = env;
    this.#operations = operations;
    this.#policy = options.policy ?? "ask";
    this.#answer = options.answer;
    for (const vfs of env.all) this.#watch(vfs);
  }

  /** Changes the last worker made (or began). */
  get changes(): number {
    return this.#changes;
  }

  /** Runs one worker; `undefined` when it was killed. */
  async run(kill?: Kill): Promise<ExecutionOutcome | undefined> {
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
      for (const vfs of this.#env.all) await removePartials(vfs, vfs.root);
    }
  }

  #execute(): Promise<ExecutionOutcome> {
    const reports = this.#reports();
    return executePlan({
      jobId: JOB_ID,
      plan: createPlan({
        id: "plan-1" as PlanId,
        title: "Test",
        origin: { kind: "core" },
        operations: this.#operations,
        conflictPolicy: this.#policy,
      }),
      roots: this.#env.roots,
      recordedSteps: new Map(this.#stored),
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
        const { ref, status } = unwrap(stepFromDto(dto));
        if (status === "done" || status === "skipped") this.#stored.set(ref, { ref, status });
      }
    }
    if (message.type === "stepsIntended") {
      for (const dto of message.steps) {
        const { ref, target, intent } = unwrap(intendedStepFromDto(dto));
        this.#stored.set(ref, { ref, status: "started", target, intent });
      }
    }
  }

  #watch(vfs: InMemoryVfs): void {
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

async function removePartials(vfs: InMemoryVfs, dir: VfsPath): Promise<void> {
  const listed = unwrap(await vfs.list(dir));
  for (const entry of listed.entries) {
    if (entry.kind === "directory") await removePartials(vfs, entry.path);
    else if (isPartialFileFor(entry.path, JOB_ID)) unwrap(await vfs.remove(entry.path, { recursive: false }));
  }
}

/** Every item of the roots by path, with the content of files. */
export async function treeOf(all: readonly InMemoryVfs[]): Promise<Record<string, string>> {
  const tree: Record<string, string> = {};
  const visit = async (vfs: InMemoryVfs, dir: VfsPath): Promise<void> => {
    for (const entry of unwrap(await vfs.list(dir)).entries) {
      tree[entry.path.toString()] =
        entry.kind === "file" ? `file ${vfs.readText(entry.path.pathText) ?? ""}` : entry.kind;
      if (entry.kind === "directory") await visit(vfs, entry.path);
    }
  };
  for (const vfs of all) await visit(vfs, vfs.root);
  return tree;
}
