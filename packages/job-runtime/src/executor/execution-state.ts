import type { ConflictAnswer, VfsProvider } from "@fdash-app/application";
import {
  type DomainError,
  domainError,
  type Entry,
  type EntryName,
  err,
  type IntendedStep,
  type JobStep,
  type JobStepStatus,
  ok,
  parseEntryName,
  partialFileName,
  type RecordedOutcome,
  type Result,
  type StepRef,
  unwrap,
  type VfsPath,
} from "@fdash-app/domain";
import { ConflictResolver } from "./conflict-resolver.ts";
import { FolderMarkers } from "./folder-markers.ts";
import { FolderViews } from "./folder-views.ts";
import { KeptSources } from "./kept-sources.ts";
import { ProgressTracker } from "./progress-tracker.ts";
import { StepWindow } from "./step-window.ts";
import { TargetNames } from "./target-names.ts";
import type { ExecutionInput, IntendOptions, UserQuestion } from "./types.ts";

/** Shared state of one plan execution: providers, step numbering, progress, skips and warnings. */
export class ExecutionState {
  readonly input: ExecutionInput;
  readonly progress: ProgressTracker;
  readonly conflicts: ConflictResolver;
  /** Names the target roots cannot store (G45), asked about in the scan phase. */
  readonly names: TargetNames;
  /** Prepared file steps that did not run yet; everything else runs them first. */
  readonly window: StepWindow;
  /** Finds out when a source and a target folder are one folder behind two paths. */
  readonly views: FolderViews;
  /** Marks the folder an operation writes into while its source is walked. */
  readonly markers: FolderMarkers;
  /** Items nothing may delete or replace, because an earlier step did not take them. */
  readonly kept: KeptSources;
  readonly warnings: string[] = [];
  /** Operations whose folder could not be checked against its target in the scan phase. */
  readonly unmarked = new Set<number>();
  itemsSkipped = 0;
  /** Steps recorded as done whose result is gone. */
  readonly #repeated = new Set<StepRef>();
  #seq = 0;

  constructor(input: ExecutionInput) {
    this.input = input;
    this.progress = new ProgressTracker(input.clock, (progress) => input.reporter.progress(progress));
    this.window = new StepWindow(this);
    this.views = new FolderViews(this);
    this.markers = new FolderMarkers(this);
    this.kept = new KeptSources(input.plan, input.continues ? input.recordedSteps : undefined);
    this.conflicts = new ConflictResolver(this);
    this.names = new TargetNames({
      provider: (path) => this.provider(path),
      ask: (question) => this.ask(question),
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
        childCounts: false,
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

  /** What an earlier attempt recorded about a step, if any that still counts. */
  recorded(ref: StepRef): RecordedOutcome | undefined {
    return this.#repeated.has(ref) ? undefined : this.input.recordedSteps.get(ref);
  }

  /** The result of a step recorded as done is gone, so it is decided and done afresh. */
  repeat(ref: StepRef): void {
    this.#repeated.add(ref);
  }

  /**
   * Records steps before they begin (brief 7.4). A cancelled job is not kept waiting and records nothing,
   * so ask `checkCancelled` next; what changes files after a cancel too says so (`evenIfCancelled`).
   */
  async intend(steps: readonly IntendedStep[], options?: IntendOptions): Promise<void> {
    await this.input.reporter.stepsIntended(steps, options);
  }

  /** Asks the user, after the steps decided before ran: the answer may take long. */
  async ask(question: UserQuestion): Promise<Result<ConflictAnswer, DomainError>> {
    const ran = await this.window.run();
    if (!ran.ok) return ran;
    return this.markers.without(async () => {
      const answer = await this.input.reporter.ask(question);
      return answer === undefined ? err(domainError("CANCELLED", "The job was cancelled")) : ok(answer);
    });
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
    const partial = parent === undefined ? undefined : this.#partialIn(parent, seq);
    this.progress.current(current);
    this.input.reporter.stepStarted(ref, current, partial);
    return partial === undefined ? { seq } : { seq, partial };
  }

  /**
   * A temporary file of step `ref` in `folder`, announced like the one of a step that writes. `name`
   * is that of an earlier one in another folder, to use it again.
   */
  temporaryIn(ref: StepRef, folder: VfsPath, name?: EntryName): VfsPath {
    if (name === undefined) this.#seq += 1;
    const path = name === undefined ? this.#partialIn(folder, this.#seq) : folder.child(name);
    this.input.reporter.stepStarted(ref, folder, path);
    return path;
  }

  #partialIn(folder: VfsPath, seq: number): VfsPath {
    return folder.child(unwrap(parseEntryName(partialFileName(this.input.jobId, seq))));
  }

  /** `kept`: skipped by the job itself, not by the conflict policy, so its source must stay. */
  finishStep(
    seq: number,
    operationIndex: number,
    ref: StepRef,
    end: JobStepStatus | "kept",
    paths: { readonly source?: VfsPath; readonly target?: VfsPath },
    bytes = 0,
  ): void {
    const status = end === "kept" ? "skipped" : end;
    if (status === "skipped") this.itemsSkipped += 1;
    if (end === "kept") this.kept.keep(ref);
    if (end === "skipped") this.kept.skipped(ref);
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

  /**
   * Whether `path` holds an item an earlier step did not take (`KeptSources`), so that it must stay; then the
   * user is told. Ask before anything deletes or replaces it.
   */
  mustKeep(path: VfsPath): boolean {
    const kept = this.kept.has(path);
    if (kept)
      this.warn(
        "Kept, because an earlier step left it or an item in it alone, or its copy was changed or removed",
        path,
      );
    return kept;
  }

  warn(message: string, path: VfsPath): void {
    this.warnings.push(`${message}: ${path.toString()}`);
    this.input.reporter.warn(message, { path: path.toString() });
  }
}
