import { expect } from "vitest";
import { filesOf, type Kill, type KillableEnv, KillableJob } from "./killed-plan.ts";
import type { KillCase } from "./killed-plan-cases.ts";

type Tree = Record<string, string>;

/**
 * Retries a job whose worker was killed at `kill` until one attempt ends (`again`: that one is killed
 * too and retried once more) and checks what it leaves. The files are those of an undisturbed run,
 * `expected`, whatever the conflict policy. Answers false when the plan cannot be retried from there.
 */
export async function expectRetried(
  env: KillableEnv,
  { operations, caseSensitive: _, ...options }: KillCase,
  expected: Tree,
  kill: Kill,
  again?: Kill,
): Promise<boolean> {
  const job = new KillableJob(env, [...operations], options);
  await job.run(kill);
  for (const next of again === undefined ? [undefined] : [again, undefined]) {
    const left = await filesOf(env);
    const retry = await job.retry();
    if (retry === "refused") {
      expect([kill, again, await filesOf(env)]).toEqual([kill, again, left]);
      return false;
    }
    if (retry === "nothingLeft") break;
    const outcome = await job.run(next);
    if (next !== undefined && outcome === undefined) continue;
    expect([kill, again, outcome]).toMatchObject([kill, again, { status: "succeeded" }]);
    break;
  }
  expect([kill, again, await filesOf(env)]).toEqual([kill, again, expected]);
  return true;
}
