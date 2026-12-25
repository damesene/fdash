import { CONSTANT_JOBS, CORE_JOBS, gatedJobs, type System } from "./gated-jobs.ts";
import type { Plan } from "./plan.ts";
import { recordName } from "./records.ts";

/** What GitHub tells about a job in `needs`. */
export type JobResults = Readonly<Record<string, { readonly result: string }>>;

/**
 * Why the run did not pass, empty when it did. A job may be skipped only when the plan has a record for each of its
 * parts; one that is not known here, or is missing, is a problem too.
 */
export function verdictProblems(results: JobResults, plan: Plan | undefined): readonly string[] {
  if (plan === undefined) return ["There is no plan, so nobody knows what had to run"];
  const problems: string[] = [];
  const known = new Set<string>();
  const expectResult = (id: string, expected: "success" | "skipped") => {
    known.add(id);
    const result = results[id]?.result ?? "missing";
    if (result !== expected) problems.push(`${id}: ${result} instead of ${expected}`);
  };

  for (const id of CONSTANT_JOBS) expectResult(id, "success");
  const needed = new Set<System>();
  for (const [id, { parts, usesCore }] of gatedJobs) {
    const runs = plan.jobs[id] ?? [];
    for (const part of parts) {
      const record = plan.passed[part.id];
      const isRun = runs.some((entry) => entry.id === part.id);
      if (isRun && usesCore) needed.add(part.system);
      if (!isRun && (plan.full || !record?.startsWith(recordName(part.id, ""))))
        problems.push(`${id}: ${part.name} was left out without a record of a pass`);
    }
    expectResult(id, runs.length > 0 ? "success" : "skipped");
  }
  for (const [system, id] of Object.entries(CORE_JOBS))
    expectResult(id, needed.has(system as System) ? "success" : "skipped");
  for (const id of Object.keys(results))
    if (!known.has(id)) problems.push(`${id}: a job that tooling/ci/src/gated-jobs.ts does not know`);
  return problems;
}
