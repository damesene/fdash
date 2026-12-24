import type { ConflictAnswer } from "@fdash-app/application";
import type { ConflictResolution, DomainError, Entry, Result, VfsPath } from "@fdash-app/domain";
import { domainError, err, numberedName, ok, pathKey } from "@fdash-app/domain";
import type { StepWindow } from "./step-window.ts";
import type { ExecutionInput, UserQuestion } from "./types.ts";

/** What the resolver needs: the plan's policy, a way to ask, and lookups. */
export interface ConflictContext {
  readonly input: Pick<ExecutionInput, "plan" | "roots">;
  readonly window: Pick<StepWindow, "run">;
  stat(path: VfsPath): Promise<Result<Entry, DomainError>>;
  ask(question: UserQuestion): Promise<Result<ConflictAnswer, DomainError>>;
  /** Whether the item must stay, because a step an operation relies on was skipped. */
  mustKeep(path: VfsPath): boolean;
}

/**
 * What happens to the source: a `content` has none (its `path` is only where it goes), a `rename`
 * onto the item's own entry changes at most the case of its name.
 */
export type Taking = "copy" | "move" | "rename" | "content";

/** What to do with one item whose target may exist. */
export type TargetDecision =
  | {
      readonly action: "write";
      readonly to: VfsPath;
      readonly overwrite: boolean;
      readonly existing?: Entry;
      /** The existing target is the source itself under another case of its name. */
      readonly sameItem?: true;
    }
  | {
      readonly action: "skip";
      readonly existing: Entry;
      /** `kept`: the existing item must stay, whatever the policy says; else the policy's choice. */
      readonly end: "skipped" | "kept";
    };

/** Candidates tried for the `rename` policy before giving up. */
const MAX_NUMBERED_NAMES = 10_000;

/**
 * Applies the plan's conflict policy (brief 7.5). With `ask` the user is asked through the
 * reporter; an answer with "apply to all" is remembered for the rest of the job.
 */
export class ConflictResolver {
  readonly #state: ConflictContext;
  #forAll: ConflictResolution | undefined;

  constructor(state: ConflictContext) {
    this.#state = state;
  }

  /**
   * Decides for `source` going to `to`. Two folders never conflict (the copy merges); a folder is
   * never replaced by a file or the other way round (`ALREADY_EXISTS` when the decision is to
   * overwrite). An existing target that is the source itself is no conflict either: a rename or
   * move to another case of the name goes on, anything else is refused (`CYCLE`), also when links
   * or overlapping roots hide that both paths lead to one item. Replacing it would lose it.
   * An existing item that must stay (`KeptSources`) is never replaced, and nobody is asked.
   */
  async decide(source: Entry, to: VfsPath, taking: Taking): Promise<Result<TargetDecision, DomainError>> {
    const existing = await this.#state.stat(to);
    if (!existing.ok) {
      return existing.error.code === "NOT_FOUND" ? ok({ action: "write", to, overwrite: false }) : existing;
    }
    const same = taking === "content" ? ok(false) : await this.isOneItem(source, existing.value);
    if (!same.ok) return same;
    if (same.value) {
      return changesCaseOnly(source.path, to, taking)
        ? ok({ action: "write", to, overwrite: false, existing: existing.value, sameItem: true })
        : err(ontoItself(source.path, to));
    }
    if (source.kind === "directory" && existing.value.kind === "directory") {
      return ok({ action: "write", to, overwrite: false, existing: existing.value });
    }
    const { conflictPolicy } = this.#state.input.plan;
    if (conflictPolicy !== "rename" && conflictPolicy !== "skip" && this.#state.mustKeep(to)) {
      return ok({ action: "skip", existing: existing.value, end: "kept" });
    }
    const resolution = await this.#resolution(source, existing.value);
    if (!resolution.ok) return resolution;
    switch (resolution.value) {
      case "skip":
        return ok({ action: "skip", existing: existing.value, end: "skipped" });
      case "overwrite":
        if (source.kind === "directory" || existing.value.kind === "directory") {
          return err(
            domainError("ALREADY_EXISTS", "A folder and a file cannot replace each other", {
              path: to.toString(),
            }),
          );
        }
        return ok({ action: "write", to, overwrite: true, existing: existing.value });
      case "rename": {
        const free = await this.#freeName(to);
        return free.ok ? ok({ action: "write", to: free.value, overwrite: false }) : free;
      }
    }
  }

  /** Whether both paths lead to one directory entry; two hard links are two. */
  async isOneItem(source: Entry, existing: Entry): Promise<Result<boolean, DomainError>> {
    if (source.identity !== existing.identity) return ok(false);
    if (source.identity === undefined) return ok(this.#isOnePath(source.path, existing.path));
    return this.#state.input.roots.sameEntry(source.path, existing.path);
  }

  /** Without identities only the paths can tell, with the root's case rules. */
  #isOnePath(a: VfsPath, b: VfsPath): boolean {
    const provider = a.mount === undefined ? this.#state.input.roots.provider(a.rootId) : undefined;
    const caseSensitive = provider?.ok !== true || provider.value.capabilities().caseSensitive;
    return pathKey(a, caseSensitive) === pathKey(b, caseSensitive);
  }

  async #resolution(source: Entry, existing: Entry): Promise<Result<ConflictResolution, DomainError>> {
    switch (this.#state.input.plan.conflictPolicy) {
      case "overwrite":
        return ok("overwrite");
      case "skip":
        return ok("skip");
      case "rename":
        return ok("rename");
      case "overwriteIfNewer":
        return ok(source.mtimeMs > existing.mtimeMs ? "overwrite" : "skip");
      case "ask": {
        if (this.#forAll !== undefined) return ok(this.#forAll);
        const answer = await this.#state.ask({
          kind: "conflict",
          source: source.path,
          target: existing.path,
          ...(source.size === undefined ? {} : { sourceSize: source.size }),
          ...(existing.size === undefined ? {} : { targetSize: existing.size }),
          sourceMtimeMs: source.mtimeMs,
          targetMtimeMs: existing.mtimeMs,
        });
        if (!answer.ok) return answer;
        if (answer.value.applyToAll) this.#forAll = answer.value.resolution;
        return ok(answer.value.resolution);
      }
    }
  }

  /**
   * `name (2).ext`, `name (3).ext`, ... : the first that does not exist, after the steps before,
   * which may take one of them, ran.
   */
  async #freeName(to: VfsPath): Promise<Result<VfsPath, DomainError>> {
    const parent = to.parent();
    const name = to.name;
    if (parent === undefined || name === undefined) {
      return err(domainError("VALIDATION_ERROR", "A root cannot be a target", { path: to.toString() }));
    }
    const ran = await this.#state.window.run();
    if (!ran.ok) return ran;
    for (let n = 2; n < MAX_NUMBERED_NAMES; n += 1) {
      const candidate = parent.child(numberedName(name, n));
      const existing = await this.#state.stat(candidate);
      if (!existing.ok && existing.error.code === "NOT_FOUND") return ok(candidate);
      if (!existing.ok) return existing;
    }
    return err(domainError("ALREADY_EXISTS", "No free numbered name was found", { path: to.toString() }));
  }
}

/** A rename or move inside one folder to a name that differs from the old one at most in case. */
function changesCaseOnly(from: VfsPath, to: VfsPath, taking: Taking): boolean {
  const [folder, target] = [from.parent(), to.parent()];
  return (
    (taking === "rename" || taking === "move") &&
    folder !== undefined &&
    target !== undefined &&
    folder.equals(target) &&
    from.name !== to.name
  );
}

export function ontoItself(from: VfsPath, to: VfsPath): DomainError {
  return domainError("CYCLE", "The item is already in this folder", {
    from: from.toString(),
    to: to.toString(),
  });
}
