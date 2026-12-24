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
 * Items that a job going on after an earlier attempt left where they are, because their step was
 * skipped: the copy, the move or the archive a later operation relies on was not made. Such an item
 * may be the only one left, so nothing of this attempt deletes or replaces it. Files change between
 * two attempts, so a skip then proves no other copy, whatever attempt decided it. A first attempt
 * keeps nothing here: there a skip and a later delete are what the plan says.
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

  /** The step was skipped: its source stays. */
  skipped(ref: StepRef): void {
    if (this.#recorded === undefined) return;
    const step = parseStepRef(ref);
    const operation = step === undefined ? undefined : this.#plan.operations[step.operationIndex];
    if (step === undefined || operation === undefined) return;
    for (const source of operationSources(operation)) {
      const item = isTree(operation) ? step.relative.reduce((at, name) => at.child(name), source) : source;
      this.#items.add(keyOf(item));
      for (const folder of foldersAbove(item)) this.#above.add(folder);
    }
  }

  /** Whether `path` is a kept item, holds one or lies in one. */
  has(path: VfsPath): boolean {
    if (this.#recorded === undefined) return false;
    if (!this.#read) {
      this.#read = true;
      for (const [ref, { status }] of this.#recorded) if (status === "skipped") this.skipped(ref);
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
