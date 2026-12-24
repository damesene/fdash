import {
  type Entry,
  type Operation,
  type Plan,
  parseStepRef,
  pathKey,
  type RecordedOutcome,
  type StepIntent,
  type StepRef,
  stepLanded,
  type VfsPath,
} from "@fdash-app/domain";

type Changed = Exclude<RecordedOutcome, { status: "skipped" }>;

/** An operation of an earlier attempt that took the item of a path away or put another one there. */
interface Change {
  readonly index: number;
  /** Not reported as ended: it may have happened or not. */
  readonly begun: StepIntent | undefined;
  /** For an item taken away: where it went, `undefined` when it was deleted. */
  readonly to?: VfsPath;
  /** Everything below the path went or came with it. */
  readonly tree: boolean;
}

/** What became of an item of the job: its last known place, or that a later step ended it on purpose. */
export type Followed =
  { readonly kind: "at"; readonly path: VfsPath; readonly moved: boolean } | { readonly kind: "spent" };

/**
 * What the recorded steps of a job did to a path after the operation with a given index, so that an
 * item missing or different there is not taken for the user's doing. Nobody asks about an operation
 * before `first`.
 */
export class LaterChanges {
  readonly #keyOf: (path: VfsPath) => string;
  readonly #taken = new Map<string, Change[]>();
  readonly #put = new Map<string, Change[]>();

  constructor(
    plan: Plan,
    recorded: ReadonlyMap<StepRef, RecordedOutcome>,
    first: number,
    caseSensitive: (path: VfsPath) => boolean,
  ) {
    this.#keyOf = (path) => pathKey(path, caseSensitive(path));
    const walked = new Set<number>();
    const partly = new Set<number>();
    for (const [ref, { status }] of recorded) {
      const step = parseStepRef(ref);
      if (step === undefined || step.relative.length === 0) continue;
      walked.add(step.operationIndex);
      if (status === "skipped") partly.add(step.operationIndex);
    }
    for (const [ref, outcome] of recorded) {
      const step = parseStepRef(ref);
      const operation = step === undefined ? undefined : plan.operations[step.operationIndex];
      if (step === undefined || operation === undefined || outcome.status === "skipped") continue;
      const { operationIndex: index, relative } = step;
      if (index <= first) continue;
      const whole = relative.length === 0;
      // A folder that kept a skipped item was not taken; its other items were, one by one.
      if (!whole || !partly.has(index)) this.#addTaken(operation, relative, index, outcome);
      if (!whole || !walked.has(index)) this.#addPut(operation, index, outcome);
    }
  }

  #addTaken(operation: Operation, relative: readonly string[], index: number, outcome: Changed): void {
    if (operation.type !== "delete" && operation.type !== "move" && operation.type !== "rename") return;
    const top = operation.type === "move" ? operation.from : operation.path;
    const path = (relative as VfsPath["segments"]).reduce((at, name) => at.child(name), top);
    const to = operation.type === "delete" ? undefined : outcome.target;
    add(this.#taken, this.#keyOf(path), {
      index,
      begun: outcome.status === "started" ? outcome.intent : undefined,
      tree: true,
      ...(to === undefined ? {} : { to }),
    });
  }

  #addPut(operation: Operation, index: number, outcome: Changed): void {
    if (operation.type === "delete" || outcome.target === undefined) return;
    add(this.#put, this.#keyOf(outcome.target), {
      index,
      begun: outcome.status === "started" ? outcome.intent : undefined,
      tree: operation.type === "move" || operation.type === "rename",
    });
  }

  /**
   * Whether `entry` is no longer the item an operation `index` read at its path: a later step took
   * that one away or put this one there.
   */
  replaced(entry: Entry, index: number): boolean {
    const later = (changes: Map<string, Change[]>) => this.#on(changes, entry.path, index);
    return (
      later(this.#taken).some(({ change }) => change.begun === undefined) ||
      later(this.#put).some(
        ({ change, exact }) =>
          change.begun === undefined || (exact && stepLanded(change.begun, entry, undefined)),
      )
    );
  }

  /** Where the result an operation `index` left at `path` is now. `there`: whether `path` has an item. */
  async follow(path: VfsPath, index: number, there: (path: VfsPath) => Promise<boolean>): Promise<Followed> {
    let [at, after, moved] = [path, index, false];
    for (;;) {
      const [taken] = this.#on(this.#taken, at, after);
      const [put] = this.#on(this.#put, at, after);
      if (put !== undefined && (taken === undefined || put.change.index < taken.change.index)) {
        return { kind: "spent" };
      }
      if (taken === undefined) return { kind: "at", path: at, moved };
      const { change, above } = taken;
      // Begun only: while the item is still at its place, that step did not happen.
      if (change.begun !== undefined && (await there(at))) return { kind: "at", path: at, moved };
      if (change.to === undefined) return { kind: "spent" };
      at = at.segments.slice(at.segments.length - above).reduce((to, name) => to.child(name), change.to);
      after = change.index;
      moved = true;
    }
  }

  /** Changes of `path` itself or of a folder above it by operations after `index`, the first one first. */
  #on(changes: ReadonlyMap<string, Change[]>, path: VfsPath, index: number) {
    const found: { readonly change: Change; readonly exact: boolean; readonly above: number }[] = [];
    if (changes.size === 0) return found;
    let above = 0;
    for (let at: VfsPath | undefined = path; at !== undefined; at = at.parent()) {
      for (const change of changes.get(this.#keyOf(at)) ?? []) {
        if (change.index > index && (above === 0 || change.tree)) {
          found.push({ change, exact: above === 0, above });
        }
      }
      above += 1;
    }
    return found.sort((a, b) => a.change.index - b.change.index);
  }
}

function add(changes: Map<string, Change[]>, key: string, change: Change): void {
  const all = changes.get(key);
  if (all === undefined) changes.set(key, [change]);
  else all.push(change);
}
