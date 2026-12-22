import type { ConflictResolution, DomainError, Entry, Result, VfsPath } from "@fdash-app/domain";
import { domainError, err, numberedName, ok } from "@fdash-app/domain";
import type { ExecutionInput } from "./types.ts";

/** What the resolver needs: the plan's policy, a way to ask, and lookups. */
export interface ConflictContext {
  readonly input: Pick<ExecutionInput, "plan" | "reporter">;
  stat(path: VfsPath): Promise<Result<Entry, DomainError>>;
}

/** What to do with one item whose target may exist. */
export type TargetDecision =
  | { readonly action: "write"; readonly to: VfsPath; readonly overwrite: boolean; readonly existing?: Entry }
  | { readonly action: "skip"; readonly existing: Entry };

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
   * overwrite). `sameItem` tells whether the existing target is the source itself (a case-only
   * rename on a case-insensitive root), which is no conflict either.
   */
  async decide(source: Entry, to: VfsPath, sameItem = false): Promise<Result<TargetDecision, DomainError>> {
    const existing = await this.#state.stat(to);
    if (!existing.ok) {
      return existing.error.code === "NOT_FOUND" ? ok({ action: "write", to, overwrite: false }) : existing;
    }
    if (sameItem || (source.kind === "directory" && existing.value.kind === "directory")) {
      return ok({ action: "write", to, overwrite: false, existing: existing.value });
    }
    const resolution = await this.#resolution(source, existing.value);
    if (!resolution.ok) return resolution;
    switch (resolution.value) {
      case "skip":
        return ok({ action: "skip", existing: existing.value });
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
        const answer = await this.#state.input.reporter.ask({
          kind: "conflict",
          source: source.path,
          target: existing.path,
          ...(source.size === undefined ? {} : { sourceSize: source.size }),
          ...(existing.size === undefined ? {} : { targetSize: existing.size }),
          sourceMtimeMs: source.mtimeMs,
          targetMtimeMs: existing.mtimeMs,
        });
        if (answer === undefined) return err(domainError("CANCELLED", "The job was cancelled"));
        if (answer.applyToAll) this.#forAll = answer.resolution;
        return ok(answer.resolution);
      }
    }
  }

  /** `name (2).ext`, `name (3).ext`, ... : the first that does not exist. */
  async #freeName(to: VfsPath): Promise<Result<VfsPath, DomainError>> {
    const parent = to.parent();
    const name = to.name;
    if (parent === undefined || name === undefined) {
      return err(domainError("VALIDATION_ERROR", "A root cannot be a target", { path: to.toString() }));
    }
    for (let n = 2; n < MAX_NUMBERED_NAMES; n += 1) {
      const candidate = parent.child(numberedName(name, n));
      const existing = await this.#state.stat(candidate);
      if (!existing.ok && existing.error.code === "NOT_FOUND") return ok(candidate);
      if (!existing.ok) return existing;
    }
    return err(domainError("ALREADY_EXISTS", "No free numbered name was found", { path: to.toString() }));
  }
}
