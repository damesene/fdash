import { expect } from "vitest";
import { type Kill, type KillableEnv, KillableJob, treeOf } from "./killed-plan.ts";
import type { KillCase } from "./killed-plan-cases.ts";

type Tree = Record<string, string>;

/**
 * Retries a job whose worker was killed at `kill` until one attempt ends (`again`: that one is killed
 * too and retried once more) and checks what it leaves. The files are those of an undisturbed run,
 * `expected`. Where the retry skips conflicts the job would have asked about or numbered, nothing is
 * lost, and what stays at its source is reported as skipped. Answers false when the plan cannot be
 * retried from there.
 */
export async function expectRetried(
  env: KillableEnv,
  { operations, retryKeeps, caseSensitive: _, ...options }: KillCase,
  expected: Tree,
  kill: Kill,
  again?: Kill,
): Promise<boolean> {
  const before = await treeOf(env.all);
  const job = new KillableJob(env, [...operations], options);
  await job.run(kill);
  let skipped = 0;
  for (const next of again === undefined ? [undefined] : [again, undefined]) {
    const left = await treeOf(env.all);
    const retry = await job.retry();
    if (retry === "refused") {
      expect([kill, again, await treeOf(env.all)]).toEqual([kill, again, left]);
      return false;
    }
    if (retry === "nothingLeft") break;
    const outcome = await job.run(next);
    if (next !== undefined && outcome === undefined) continue;
    expect([kill, again, outcome]).toMatchObject([kill, again, { status: "succeeded" }]);
    skipped = outcome?.result.itemsSkipped ?? 0;
    break;
  }
  const { [retryKeeps ?? ""]: _kept, ...tree } = await treeOf(env.all);
  if (options.policy !== "rename" && options.answer === undefined) {
    expect([kill, again, tree]).toEqual([kill, again, expected]);
    return true;
  }
  const contents = new Set(Object.values(tree));
  expect([kill, again, Object.values(before).filter((item) => !contents.has(item))]).toEqual([
    kill,
    again,
    [],
  ]);
  const stayed = operations.filter(
    (operation) =>
      operation.type === "move" &&
      tree[operation.from.toString()] !== undefined &&
      expected[operation.from.toString()] === undefined,
  );
  expect([kill, again, stayed.length === 0 || skipped > 0]).toEqual([kill, again, true]);
  return true;
}
