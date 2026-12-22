import type { Clock } from "@fdash-app/application";
import type { JobProgress, VfsPath } from "@fdash-app/domain";

/** At most four progress messages per second (brief 7.3). */
const PROGRESS_INTERVAL_MS = 250;

/** Counts work done and reports it, throttled; phase changes and the end are always reported. */
export class ProgressTracker {
  readonly #clock: Clock;
  readonly #emit: (progress: JobProgress) => void;
  #phase: JobProgress["phase"] = "scanning";
  #bytesDone = 0;
  #itemsDone = 0;
  #bytesTotal: number | undefined;
  #itemsTotal: number | undefined;
  #current: VfsPath | undefined;
  #lastEmit = Number.NEGATIVE_INFINITY;

  constructor(clock: Clock, emit: (progress: JobProgress) => void) {
    this.#clock = clock;
    this.#emit = emit;
  }

  /** Ends the scan: totals become known and the working phase starts. */
  startWorking(itemsTotal: number, bytesTotal: number): void {
    this.#phase = "working";
    this.#itemsTotal = itemsTotal;
    this.#bytesTotal = bytesTotal;
    this.flush();
  }

  /** Work found only while working (a move that has to merge into an existing folder). */
  addTotals(items: number, bytes: number): void {
    this.#itemsTotal = (this.#itemsTotal ?? 0) + items;
    this.#bytesTotal = (this.#bytesTotal ?? 0) + bytes;
  }

  current(path: VfsPath | undefined): void {
    this.#current = path;
    this.#maybeEmit();
  }

  addBytes(bytes: number): void {
    this.#bytesDone += bytes;
    this.#maybeEmit();
  }

  addItems(items: number): void {
    this.#itemsDone += items;
    this.#maybeEmit();
  }

  flush(): void {
    this.#lastEmit = this.#clock.now();
    this.#emit(this.snapshot());
  }

  snapshot(): JobProgress {
    return {
      phase: this.#phase,
      bytesDone: this.#bytesDone,
      itemsDone: this.#itemsDone,
      ...(this.#bytesTotal === undefined ? {} : { bytesTotal: Math.max(this.#bytesTotal, this.#bytesDone) }),
      ...(this.#itemsTotal === undefined ? {} : { itemsTotal: Math.max(this.#itemsTotal, this.#itemsDone) }),
      ...(this.#current === undefined ? {} : { currentItem: this.#current }),
    };
  }

  #maybeEmit(): void {
    if (this.#clock.now() - this.#lastEmit >= PROGRESS_INTERVAL_MS) this.flush();
  }
}
