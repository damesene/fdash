import type { VfsProvider } from "@fdash-app/application";
import {
  type DomainError,
  type Entry,
  err,
  type IntendedStep,
  ok,
  type Result,
  type StepRef,
  stepIntent,
  type VfsPath,
} from "@fdash-app/domain";
import type { IntendOptions } from "./types.ts";

/**
 * How a step ran: `renamed` in one go, `copied` (a move then still has to `finish`), or `skipped`
 * because the target cannot hold the item (the step has warned about it).
 */
export type StepEnd = "renamed" | "copied" | "kept";

/** Whether anything of a folder stayed in place: then its source must not be removed. */
export interface Tally {
  partly: boolean;
}

/**
 * Records a step again whose source turned out to have changed since it was recorded, so that a
 * resumed job recognises what the step puts at the target. Call it before that.
 */
export type AmendIntent = (source: Entry) => Promise<Result<void, DomainError>>;

/** A step on one file or link, with everything decided, ready to run. */
export interface PreparedStep {
  readonly operationIndex: number;
  readonly ref: StepRef;
  readonly source: Entry;
  readonly target: VfsPath;
  /** What the step replaces at the target. */
  readonly replaced: Entry | undefined;
  /** The folder the step belongs to. */
  readonly tally: Tally;
  /** `partial` is the temporary file next to the target, absent when the target is a root. */
  run(partial: VfsPath | undefined, amend: AmendIntent): Promise<Result<StepEnd, DomainError>>;
  /** Removes the source of a `copied` step once the copy is on disk; only a move has it. */
  finish?(): Promise<Result<void, DomainError>>;
}

type StepPaths = { readonly source: VfsPath; readonly target: VfsPath };

/** What the window needs from the execution: recording and numbering steps, and providers. */
export interface StepWindowHost {
  readonly progress: { addItems(items: number): void };
  now(): number;
  provider(path: VfsPath): Result<VfsProvider, DomainError>;
  checkCancelled(): Result<void, DomainError>;
  intend(steps: readonly IntendedStep[], options?: IntendOptions): Promise<void>;
  startStep(
    ref: StepRef,
    current: VfsPath,
    writesTo: VfsPath,
  ): { readonly seq: number; readonly partial?: VfsPath };
  finishStep(
    seq: number,
    operationIndex: number,
    ref: StepRef,
    end: "done" | "kept",
    paths: StepPaths,
    bytes: number,
  ): void;
  failStep(seq: number, operationIndex: number, ref: StepRef, error: DomainError, paths: StepPaths): void;
}

interface CopiedStep {
  readonly step: PreparedStep;
  readonly seq: number;
}

/** Steps recorded and synced together: few enough that a stop loses little time over them. */
const MAX_STEPS = 64;
export const GROUP_BYTES = 8 * 1024 * 1024;

/**
 * Runs file steps in order, in groups. A step must be recorded before it changes anything, and a
 * moved file must be on disk before its source goes (brief 7.4, 7.5): done for a group at once, both
 * cost little even for many small files. Whoever does anything else to the files (a folder, another
 * kind of operation, a question to the user) runs the waiting steps first.
 */
export class StepWindow {
  readonly #host: StepWindowHost;
  #steps: PreparedStep[] = [];
  #bytes = 0;
  /** Names of the sources and targets of the waiting steps. */
  readonly #touched = new Set<string>();

  constructor(host: StepWindowHost) {
    this.#host = host;
  }

  async add(step: PreparedStep): Promise<Result<void, DomainError>> {
    this.#steps.push(step);
    this.#bytes += step.source.size ?? 0;
    this.#touched.add(touchKey(step.source.path)).add(touchKey(step.target));
    return this.#steps.length >= MAX_STEPS || this.#bytes >= GROUP_BYTES ? this.run() : ok();
  }

  /** Whether any step waits. */
  get waiting(): boolean {
    return this.#steps.length > 0;
  }

  /**
   * Runs the waiting steps when one of them may change any of `paths`, so a lookup sees the result.
   * Call it for the source, and for the target once its name is final.
   */
  async settle(paths: readonly VfsPath[]): Promise<Result<void, DomainError>> {
    return paths.some((path) => this.#touched.has(touchKey(path))) ? this.run() : ok();
  }

  /**
   * Runs the waiting steps. The first failure or a cancellation stops them; files already copied
   * are still finished, so a stopped move leaves each file in one place only.
   */
  async run(): Promise<Result<void, DomainError>> {
    const steps = this.#steps;
    if (steps.length === 0) return ok();
    this.#steps = [];
    this.#bytes = 0;
    this.#touched.clear();
    await this.#host.intend(steps.map((step) => this.#intended(step)));
    const copied: CopiedStep[] = [];
    let result: Result<void, DomainError> = ok();
    for (const step of steps) {
      result = await this.#runStep(step, copied);
      if (!result.ok) break;
    }
    const finished = await this.#finish(copied);
    return result.ok ? finished : result;
  }

  async #runStep(step: PreparedStep, copied: CopiedStep[]): Promise<Result<void, DomainError>> {
    const cancelled = this.#host.checkCancelled();
    if (!cancelled.ok) return cancelled;
    const { seq, partial } = this.#host.startStep(step.ref, step.source.path, step.target);
    const end = await step.run(partial, async (source) => {
      await this.#host.intend([this.#intended({ ...step, source })]);
      return this.#host.checkCancelled();
    });
    if (!end.ok) return this.#fail({ step, seq }, end.error);
    if (end.value === "copied" && step.finish !== undefined) copied.push({ step, seq });
    else this.#end({ step, seq }, end.value);
    return ok();
  }

  async #finish(copied: readonly CopiedStep[]): Promise<Result<void, DomainError>> {
    if (copied.length === 0) return ok();
    const synced = await syncTargets(
      this.#host,
      copied.map(({ step }) => step.target),
    );
    if (!synced.ok) return synced;
    await this.#recordCopied(copied);
    let result: Result<void, DomainError> = ok();
    for (const one of copied) {
      const removed = (await one.step.finish?.()) ?? ok();
      if (removed.ok) this.#end(one, "copied");
      else {
        const failed = this.#fail(one, removed.error);
        if (result.ok) result = failed;
      }
    }
    return result;
  }

  /**
   * Where the target held an item that looked like the source, finding one there after the source is
   * gone would prove nothing; where a new file under the source's name could not be told from it (`weak`,
   * judged now, just before the source goes), it would be moved over the copy. So that the copy is made
   * is recorded first, for the group at once. After a cancel too, because the sources still go.
   */
  async #recordCopied(copied: readonly CopiedStep[]): Promise<void> {
    const unproven = copied
      .map(({ step }) => this.#intended(step))
      .filter(({ intent }) => intent.lookalike === true || intent.weak === true)
      .map((step) => ({ ...step, intent: { ...step.intent, copied: true as const } }));
    if (unproven.length > 0) await this.#host.intend(unproven, { evenIfCancelled: true });
  }

  /** What is recorded of a prepared step before it runs. */
  #intended(step: Omit<PreparedStep, "run" | "finish">): IntendedStep {
    return {
      operationIndex: step.operationIndex,
      ref: step.ref,
      source: step.source.path,
      target: step.target,
      intent: stepIntent(step.source, step.replaced, this.#host.now()),
    };
  }

  #end({ step, seq }: CopiedStep, end: StepEnd): void {
    if (end === "kept") step.tally.partly = true;
    const paths = { source: step.source.path, target: step.target };
    const bytes = end === "copied" ? (step.source.size ?? 0) : 0;
    this.#host.finishStep(seq, step.operationIndex, step.ref, end === "kept" ? "kept" : "done", paths, bytes);
    this.#host.progress.addItems(1);
  }

  #fail({ step, seq }: CopiedStep, error: DomainError): Result<void, DomainError> {
    const paths = { source: step.source.path, target: step.target };
    this.#host.failStep(seq, step.operationIndex, step.ref, error, paths);
    return err(error);
  }
}

/** One request per provider, so a disk can write the files of a group together. */
async function syncTargets(
  host: StepWindowHost,
  targets: readonly VfsPath[],
): Promise<Result<void, DomainError>> {
  const byProvider = new Map<VfsProvider, VfsPath[]>();
  for (const target of targets) {
    const provider = host.provider(target);
    if (!provider.ok) return provider;
    const paths = byProvider.get(provider.value) ?? [];
    paths.push(target);
    byProvider.set(provider.value, paths);
  }
  for (const [provider, paths] of byProvider) {
    const synced = await provider.sync(paths);
    if (!synced.ok) return synced;
  }
  return ok();
}

/**
 * Equal for any two paths that may be one: case and Unicode composition ignored, and the folder left
 * out, because links and overlapping roots give one folder several paths.
 */
function touchKey(path: VfsPath): string {
  return (path.name ?? "").toLowerCase().normalize("NFC");
}
