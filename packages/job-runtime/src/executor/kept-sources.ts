import {
  type Operation,
  operationSources,
  type Plan,
  parseStepRef,
  type RecordedOutcome,
  type StepRef,
  type VfsPath,
} from "@fdash-app/domain";

/**
 * Items left where they are because their step was skipped, or because its result is no longer what the
 * job made: the copy, the move or the archive a later operation relies on does not exist. Such an item may be the only one left, so nothing deletes or
 * replaces it.
 *
 * In a first attempt these are the items the job itself could not take (`keep`); one skipped by the
 * user's conflict policy is not among them, because the plan then says what a later delete does. In
 * an attempt after an earlier one every skipped item is (`skipped`): files change between the two, so
 * a skip proves no other copy, whatever attempt decided it.
 *
 * Names are compared without case and composition, so two items may count as one: then one more is
 * kept. An item that a later step moves elsewhere is not followed.
 */
export class KeptSources {
  readonly #plan: Plan;
  /** Steps of earlier attempts, read when the first question comes; `undefined` in a first attempt. */
  readonly #recorded: ReadonlyMap<StepRef, RecordedOutcome> | undefined;
  readonly #items = new Set<string>();
  /** Every folder above one of the items. */
  readonly #above = new Set<string>();
  #read = false;

  constructor(plan: Plan, recorded: ReadonlyMap<StepRef, RecordedOutcome> | undefined) {
    this.#plan = plan;
    this.#recorded = recorded;
  }

  /** The step was skipped by the conflict policy or the user. */
  skipped(ref: StepRef): void {
    if (this.#recorded !== undefined) this.keep(ref);
  }

  /** The job itself did not do the step: its source stays, in any attempt. */
  keep(ref: StepRef): void {
    for (const item of this.sourcesOf(ref)) this.keepItem(item);
  }

  keepItem(item: VfsPath): void {
    this.#items.add(keyOf(item));
    for (const folder of foldersAbove(item)) this.#above.add(folder);
  }

  /** What the step took or read, at the place it had then. */
  sourcesOf(ref: StepRef): VfsPath[] {
    const step = parseStepRef(ref);
    const operation = step === undefined ? undefined : this.#plan.operations[step.operationIndex];
    if (step === undefined || operation === undefined) return [];
    return operationSources(operation).map((source) =>
      isTree(operation) ? step.relative.reduce((at, name) => at.child(name), source) : source,
    );
  }

  /** Whether `path` is a kept item, holds one or lies in one. */
  has(path: VfsPath): boolean {
    if (this.#recorded !== undefined && !this.#read) {
      this.#read = true;
      for (const [ref, { status }] of this.#recorded) if (status === "skipped") this.keep(ref);
    }
    if (this.#items.size === 0) return false;
    const key = keyOf(path);
    return (
      this.#items.has(key) || this.#above.has(key) || foldersAbove(path).some((at) => this.#items.has(at))
    );
  }
}

/** Its steps are named by the path below its source; those of a plugin by its outputs. */
function isTree(operation: Operation): boolean {
  return operation.type === "copy" || operation.type === "move";
}

function foldersAbove(path: VfsPath): string[] {
  const folders: string[] = [];
  for (let at = path.parent(); at !== undefined; at = at.parent()) folders.push(keyOf(at));
  return folders;
}

function keyOf(path: VfsPath): string {
  return path.toString().toLowerCase().normalize("NFC");
}
