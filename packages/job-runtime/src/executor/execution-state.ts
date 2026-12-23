import type { VfsProvider } from "@fdash-app/application";
import {
  type DomainError,
  domainError,
  type Entry,
  err,
  type JobStep,
  type JobStepStatus,
  ok,
  parseEntryName,
  partialFileName,
  type Result,
  type StepRef,
  type VfsPath,
} from "@fdash-app/domain";
import { ConflictResolver } from "./conflict-resolver.ts";
import { ProgressTracker } from "./progress-tracker.ts";
import { TargetNames } from "./target-names.ts";
import type { ExecutionInput } from "./types.ts";

/** Shared state of one plan execution: providers, step numbering, progress, skips and warnings. */
export class ExecutionState {
  readonly input: ExecutionInput;
  readonly progress: ProgressTracker;
  readonly conflicts: ConflictResolver;
  /** Names the target roots cannot store (G45), asked about in the scan phase. */
  readonly names: TargetNames;
  readonly warnings: string[] = [];
  itemsSkipped = 0;
  #seq = 0;

  constructor(input: ExecutionInput) {
    this.input = input;
    this.progress = new ProgressTracker(input.clock, (progress) => input.reporter.progress(progress));
    this.conflicts = new ConflictResolver(this);
    this.names = new TargetNames({
      provider: (path) => this.provider(path),
      ask: (question) => input.reporter.ask(question),
    });
  }

  /**
   * The provider of a path's root. A mounted root (an archive) was opened before the plan ran
   * (`input.mounts`); it is read-only, so writing into it fails with `ROOT_READ_ONLY`.
   */
  provider(path: VfsPath): Result<VfsProvider, DomainError> {
    if (path.mount !== undefined) {
      const mounted = this.input.mounts?.get(path.rootKey);
      return mounted === undefined
        ? err(
            domainError("UNSUPPORTED", "This job cannot open the archive this path is in", {
              path: path.toString(),
            }),
          )
        : ok(mounted);
    }
    return this.input.roots.provider(path.rootId);
  }

  async stat(path: VfsPath): Promise<Result<Entry, DomainError>> {
    const provider = this.provider(path);
    return provider.ok ? provider.value.stat(path) : provider;
  }

  /** Every entry of a folder, following page cursors. */
  async list(path: VfsPath): Promise<Result<readonly Entry[], DomainError>> {
    const provider = this.provider(path);
    if (!provider.ok) return provider;
    const entries: Entry[] = [];
    let cursor: string | undefined;
    do {
      const page = await provider.value.list(path, {
        signal: this.input.signal,
        ...(cursor === undefined ? {} : { cursor }),
      });
      if (!page.ok) return page;
      // One push per entry: spreading a page as arguments overflows the stack above about 120,000.
      for (const entry of page.value.entries) entries.push(entry);
      cursor = page.value.complete ? undefined : page.value.cursor;
    } while (cursor !== undefined);
    return ok(entries);
  }

  /** `CANCELLED` once the user cancelled; checked between items and at every chunk. */
  checkCancelled(): Result<void, DomainError> {
    return this.input.signal.aborted ? err(domainError("CANCELLED", "The job was cancelled")) : ok();
  }

  isCompleted(ref: StepRef): boolean {
    return this.input.completedSteps.has(ref);
  }

  /**
   * Starts a numbered step and announces it. A step that writes to `writesTo` gets its temporary
   * file `.fdash-partial-<jobId>-<seq>` next to it (brief 7.5), announced before anything is written.
   */
  startStep(
    ref: StepRef,
    current: VfsPath | undefined,
    writesTo?: VfsPath,
  ): { seq: number; partial?: VfsPath } {
    this.#seq += 1;
    const seq = this.#seq;
    const parent = writesTo?.parent();
    const name = parseEntryName(partialFileName(this.input.jobId, seq));
    const partial = parent !== undefined && name.ok ? parent.child(name.value) : undefined;
    this.progress.current(current);
    this.input.reporter.stepStarted(ref, current, partial);
    return partial === undefined ? { seq } : { seq, partial };
  }

  finishStep(
    seq: number,
    operationIndex: number,
    ref: StepRef,
    status: JobStepStatus,
    paths: { readonly source?: VfsPath; readonly target?: VfsPath },
    bytes = 0,
  ): void {
    if (status === "skipped") this.itemsSkipped += 1;
    const step: JobStep = {
      seq,
      operationIndex,
      ref,
      status,
      bytes,
      ...(paths.source === undefined ? {} : { source: paths.source }),
      ...(paths.target === undefined ? {} : { target: paths.target }),
    };
    this.input.reporter.stepDone(step);
  }

  /** A step that failed is recorded with its code before the job stops. */
  failStep(
    seq: number,
    operationIndex: number,
    ref: StepRef,
    error: DomainError,
    paths: { readonly source?: VfsPath; readonly target?: VfsPath },
  ): void {
    if (error.code === "CANCELLED") return;
    this.input.reporter.stepDone({
      seq,
      operationIndex,
      ref,
      status: "failed",
      bytes: 0,
      errorCode: error.code,
      ...(paths.source === undefined ? {} : { source: paths.source }),
      ...(paths.target === undefined ? {} : { target: paths.target }),
    });
  }

  warn(message: string, path: VfsPath): void {
    this.warnings.push(`${message}: ${path.toString()}`);
    this.input.reporter.warn(message, { path: path.toString() });
  }
}
