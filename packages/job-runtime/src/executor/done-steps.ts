import {
  type DomainError,
  type Entry,
  type EntryName,
  looksCopied,
  type Operation,
  ok,
  parseStepRef,
  type Result,
  type StepRef,
  stepLanded,
  stepRef,
  type VfsPath,
} from "@fdash-app/domain";
import type { ExecutionState } from "./execution-state.ts";
import { type Found, FoundItems } from "./found-items.ts";
import { type Followed, LaterChanges } from "./later-changes.ts";

/** Operations whose result can be looked for and made again. */
const LEAVES_RESULT: ReadonlySet<Operation["type"]> = new Set([
  "copy",
  "mkdir",
  "writeFile",
  "pluginOperation",
]);

type PluginOperation = Extract<Operation, { type: "pluginOperation" }>;

/**
 * Checks what earlier attempts recorded as done before a continued job relies on it: between two
 * attempts the user may have removed, moved or edited what the first one made. Runs once, before the
 * scan, and only in a continued job.
 *
 * - A copy, an output of a plugin, a folder or a written file that is gone is made again
 *   (`ExecutionState.repeat`), as long as its source is there and no later step of the job took it.
 * - One that is gone and cannot be made again is reported. Its source may then be the only one left, so
 *   it is kept (`KeptSources`), also where a later step moved it.
 * - A copy or an output that is there but is not what the job made is left alone, and its source kept.
 * - A move or a rename leaves no source to do it again from, and a delete no result.
 */
export async function checkDoneSteps(state: ExecutionState): Promise<Result<void, DomainError>> {
  return new DoneSteps(state).check();
}

class DoneSteps {
  readonly #state: ExecutionState;
  readonly #found: FoundItems;
  readonly #later: LaterChanges;
  /** Refs recorded as done, by operation. */
  readonly #done = new Map<number, StepRef[]>();
  /** How many items each operation skipped. */
  readonly #skipped = new Map<number, number>();
  /** Steps of the operation being checked whose source is still in its place. */
  readonly #seen = new Set<StepRef>();
  /** Operations a missing result was reported of: once each, not for every file. */
  readonly #reported = new Set<number>();
  /** Finished copies by their target, built when it is first asked for. */
  #makers: Map<string, (readonly [index: number, ref: StepRef])[]> | undefined;

  constructor(state: ExecutionState) {
    this.#state = state;
    this.#found = new FoundItems(state);
    const { plan, recordedSteps } = state.input;
    for (const [ref, { status }] of recordedSteps) {
      const index = parseStepRef(ref)?.operationIndex;
      if (index === undefined) continue;
      if (status === "skipped") this.#skipped.set(index, (this.#skipped.get(index) ?? 0) + 1);
      if (status !== "done") continue;
      const refs = this.#done.get(index);
      if (refs === undefined) this.#done.set(index, [ref]);
      else refs.push(ref);
    }
    const first = plan.operations.findIndex(
      ({ type }, index) => LEAVES_RESULT.has(type) && this.#done.has(index),
    );
    this.#later = new LaterChanges(
      plan,
      recordedSteps,
      first < 0 ? Number.POSITIVE_INFINITY : first,
      (path) => {
        const provider = path.mount === undefined ? state.provider(path) : undefined;
        return provider?.ok !== true || provider.value.capabilities().caseSensitive;
      },
    );
  }

  async check(): Promise<Result<void, DomainError>> {
    for (const [index, operation] of this.#state.input.plan.operations.entries()) {
      const refs = this.#done.get(index);
      if (refs === undefined) continue;
      const cancelled = this.#state.checkCancelled();
      if (!cancelled.ok) return cancelled;
      if (operation.type === "copy") {
        const checked = await this.#copy(index, operation.from, operation.to);
        if (!checked.ok) return checked;
        for (const ref of refs) if (!this.#seen.has(ref)) await this.#withoutSource(index, ref);
        this.#seen.clear();
      } else if (operation.type === "pluginOperation") {
        await this.#outputs(index, operation, refs);
      } else if (operation.type === "mkdir" || operation.type === "writeFile") {
        const made = await this.#result(operation.path, index);
        if (made !== "spent" && made.found === "missing" && !made.moved) {
          for (const ref of refs) this.#state.repeat(ref);
        }
      }
      // Not walked again, so what stayed in it is counted here.
      if (this.#state.recorded(stepRef(index, []))?.status === "done") {
        this.#state.itemsSkipped += this.#skipped.get(index) ?? 0;
      }
    }
    return ok();
  }

  async #copy(index: number, from: VfsPath, to: VfsPath): Promise<Result<void, DomainError>> {
    const ref = stepRef(index, []);
    const source = await this.#found.entry(from);
    if (source === "missing") return ok();
    if (source === "unknown") {
      this.#seen.add(ref);
      await this.#keep(index, ref);
      return ok();
    }
    if (source.kind !== "directory") {
      await this.#item(index, ref, source);
      return ok();
    }
    if (this.#later.replaced(source, index)) return ok();
    this.#seen.add(ref);
    const whole = this.#state.recorded(ref);
    const target = whole?.status === "skipped" ? undefined : whole?.target;
    const complete = await this.#folder(index, from, target ?? to, []);
    if (!complete.ok) return complete;
    // Walked again, it goes past what is there.
    if (!complete.value) this.#state.repeat(ref);
    return ok();
  }

  /** Checks the copies of a folder's contents; whether all of them are made. */
  async #folder(
    index: number,
    from: VfsPath,
    to: VfsPath,
    relative: readonly EntryName[],
  ): Promise<Result<boolean, DomainError>> {
    const cancelled = this.#state.checkCancelled();
    if (!cancelled.ok) return cancelled;
    const children = await this.#found.entries(from);
    if (!children.ok) return children;
    let complete = true;
    if (children.value.length === 0) {
      const made = await this.#result(to, index);
      complete = made === "spent" || made.found !== "missing";
    }
    for (const child of children.value) {
      if (this.#state.markers.isMarker(child.name)) continue;
      const below = [...relative, child.name];
      const ref = stepRef(index, below);
      if (child.kind !== "directory") {
        if (!(await this.#item(index, ref, child))) complete = false;
        continue;
      }
      const recorded = this.#state.recorded(ref);
      if (recorded?.status === "skipped" || this.#later.replaced(child, index)) continue;
      this.#seen.add(ref);
      const inside = await this.#folder(index, child.path, recorded?.target ?? to.child(child.name), below);
      if (!inside.ok) return inside;
      if (!inside.value) complete = false;
    }
    return ok(complete);
  }

  /** Checks the copy of a file or link; false when it has to be made (again). */
  async #item(index: number, ref: StepRef, source: Entry): Promise<boolean> {
    const recorded = this.#state.recorded(ref);
    if (recorded?.status === "skipped" || this.#later.replaced(source, index)) return true;
    this.#seen.add(ref);
    if (recorded?.status !== "done") return false;
    if (recorded.target === undefined) return true;
    const copy = await this.#result(recorded.target, index);
    if (copy === "spent") return true;
    if (copy.found === "missing" && !copy.moved) {
      this.#state.repeat(ref);
      return false;
    }
    if (copy.found === "missing") await this.#gone(index, ref, recorded.target);
    else if (copy.found === "unknown" || !looksCopied(source, copy.found)) await this.#keep(index, ref);
    return true;
  }

  /** Checks a copy whose source is no longer where it was read, so it could not be made again. */
  async #withoutSource(index: number, ref: StepRef): Promise<void> {
    const recorded = this.#state.recorded(ref);
    if (recorded?.status !== "done" || recorded.target === undefined) return;
    const copy = await this.#result(recorded.target, index);
    if (copy === "spent") return;
    if (copy.found === "missing") {
      await this.#gone(index, ref, recorded.target);
      return;
    }
    if (copy.found !== "unknown" && copy.found.kind === "directory") return;
    for (const path of await this.#sourcesNow(index, ref)) {
      const source = await this.#found.entry(path);
      if (typeof source === "string" || typeof copy.found === "string" || !looksCopied(source, copy.found)) {
        this.#state.kept.keepItem(path);
      }
    }
  }

  /** A result that is gone and cannot be made again. */
  async #gone(index: number, ref: StepRef, target: VfsPath): Promise<void> {
    await this.#keep(index, ref);
    if (this.#reported.has(index)) return;
    this.#reported.add(index);
    this.#state.warn("Made before, but gone now, and cannot be made again", target);
  }

  async #keep(index: number, ref: StepRef): Promise<void> {
    for (const path of await this.#sourcesNow(index, ref)) this.#state.kept.keepItem(path);
  }

  /** Where the sources of a step are now, those that no later step ended. */
  async #sourcesNow(index: number, ref: StepRef): Promise<VfsPath[]> {
    const paths: VfsPath[] = [];
    for (const source of this.#state.kept.sourcesOf(ref)) {
      const found = await this.#found.entry(source);
      if (found === "unknown" || (found !== "missing" && !this.#later.replaced(found, index))) {
        paths.push(source);
        continue;
      }
      const now = await this.#follow(source, index);
      if (now.kind === "at") paths.push(now.path);
      // A copy that the job deleted since: what it was made of may be all that is left.
      else for (const from of this.#madeBy(source, index)) paths.push(...(await this.#sourcesNow(...from)));
    }
    return paths;
  }

  /** The copies before operation `index` that ended at `path`. */
  #madeBy(path: VfsPath, index: number): (readonly [index: number, ref: StepRef])[] {
    if (this.#makers === undefined) {
      this.#makers = new Map();
      for (const [at, refs] of this.#done) {
        if (this.#state.input.plan.operations[at]?.type !== "copy") continue;
        for (const ref of refs) {
          const recorded = this.#state.recorded(ref);
          if (recorded?.status !== "done" || recorded.target === undefined) continue;
          const key = recorded.target.toString();
          this.#makers.set(key, [...(this.#makers.get(key) ?? []), [at, ref]]);
        }
      }
    }
    return (this.#makers.get(path.toString()) ?? []).filter(([at]) => at < index);
  }

  async #outputs(index: number, operation: PluginOperation, refs: readonly StepRef[]): Promise<void> {
    for (const ref of refs) {
      const recorded = this.#state.recorded(ref);
      if (ref === stepRef(index, []) || recorded?.status !== "done" || recorded.target === undefined)
        continue;
      const output = await this.#result(recorded.target, index);
      if (output === "spent") continue;
      if (output.found === "missing" && !output.moved && (await this.#hasInputs(index, operation))) {
        this.#state.repeat(ref);
        this.#state.repeat(stepRef(index, []));
        continue;
      }
      if (output.found === "missing") {
        await this.#gone(index, ref, recorded.target);
        continue;
      }
      const intent = recorded.intent === undefined ? undefined : { source: recorded.intent.source };
      const unchanged =
        typeof output.found !== "string" &&
        (intent === undefined || stepLanded(intent, output.found, undefined));
      if (!unchanged) await this.#keep(index, ref);
    }
  }

  /** Whether the plugin could read everything again that it read before. */
  async #hasInputs(index: number, { inputs }: PluginOperation): Promise<boolean> {
    for (const input of inputs) {
      const found = await this.#found.entry(input);
      if (typeof found === "string" || this.#later.replaced(found, index)) return false;
    }
    return true;
  }

  /** What is at the place where the result of an operation is now; `spent`: a later step used it up. */
  async #result(
    path: VfsPath,
    index: number,
  ): Promise<{ readonly found: Found; readonly moved: boolean } | "spent"> {
    const followed = await this.#follow(path, index);
    if (followed.kind === "spent") return "spent";
    return { found: await this.#found.entry(followed.path), moved: followed.moved };
  }

  #follow(path: VfsPath, index: number): Promise<Followed> {
    return this.#later.follow(path, index, async (at) => (await this.#found.entry(at)) !== "missing");
  }
}
