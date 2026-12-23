import type { ConflictAnswer, InvalidNameQuestion, VfsProvider } from "@fdash-app/application";
import {
  type DomainError,
  displayName,
  domainError,
  err,
  type NameRules,
  nameProblem,
  ok,
  pathKey,
  type Result,
  safeName,
  type VfsPath,
} from "@fdash-app/domain";

/** Where an item goes after the name check: its target (maybe renamed), or nowhere. */
export type NameDecision = { readonly action: "write"; readonly to: VfsPath } | { readonly action: "skip" };

/** What the check needs from the execution: providers and a way to ask the user. */
export interface TargetNameContext {
  provider(path: VfsPath): Result<VfsProvider, DomainError>;
  ask(question: Omit<InvalidNameQuestion, "questionId">): Promise<ConflictAnswer | undefined>;
}

/**
 * Names the target root cannot store (G45). The scan phase calls {@link decide} for every item a
 * copy or move would write, so each refused name is asked about (`invalidName`: skip, or rename to
 * a safe name) before any byte is written; the execution calls it again for the same items and
 * gets the same answers without asking twice. Only answers the user gave one by one are kept (by
 * source path), plus one answer for all; names the root accepts cost a rules lookup.
 */
export class TargetNames {
  readonly #context: TargetNameContext;
  readonly #answers = new Map<string, "skip" | "rename">();
  #forAll: "skip" | "rename" | undefined;

  constructor(context: TargetNameContext) {
    this.#context = context;
  }

  /** The target of `source` going to `to`: as it is, renamed to a name the root accepts, or skipped. */
  async decide(source: VfsPath, to: VfsPath): Promise<Result<NameDecision, DomainError>> {
    const name = to.name;
    const parent = to.parent();
    const rules = this.#rules(to);
    if (name === undefined || parent === undefined || rules === undefined) return ok({ action: "write", to });
    const problem = nameProblem(name, rules);
    if (problem === undefined) return ok({ action: "write", to });
    const suggestedName = safeName(name, rules);
    const key = pathKey(source, true);
    let resolution = this.#answers.get(key) ?? this.#forAll;
    if (resolution === undefined) {
      const answer = await this.#context.ask({
        kind: "invalidName",
        source,
        target: to,
        problem,
        suggestedName,
      });
      if (answer === undefined) return err(domainError("CANCELLED", "The job was cancelled"));
      resolution = answer.resolution === "rename" ? "rename" : "skip";
      if (answer.applyToAll) this.#forAll = resolution;
      else this.#answers.set(key, resolution);
    }
    return ok(
      resolution === "skip" ? { action: "skip" } : { action: "write", to: parent.child(suggestedName) },
    );
  }

  /**
   * Fails with `INVALID_NAME` when the root cannot store the name of `path`: for names a plan
   * gives itself (a new folder, a rename, a written file, a plugin operation's output), which have
   * no item to skip.
   */
  check(path: VfsPath): Result<void, DomainError> {
    const name = path.name;
    const rules = this.#rules(path);
    if (name === undefined || rules === undefined) return ok();
    const problem = nameProblem(name, rules);
    if (problem === undefined) return ok();
    return err(
      domainError("INVALID_NAME", "The target cannot store this name", {
        path: path.toString(),
        problem,
        suggestedName: displayName(safeName(name, rules)),
      }),
    );
  }

  #rules(path: VfsPath): NameRules | undefined {
    const provider = this.#context.provider(path);
    return provider.ok ? provider.value.capabilities().nameRules : undefined;
  }
}
