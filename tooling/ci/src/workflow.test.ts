import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONSTANT_JOBS, CORE_JOBS, gatedJobs } from "./gated-jobs.ts";

/** The workflow does what the tables of this folder say: a job that only one of them has would never fail a run. */
const text = readFileSync(join(import.meta.dirname, "../../../.github/workflows/ci.yml"), "utf8");
const VERDICT = "ci";

/** The text of each job. */
const jobs = new Map(
  text
    .slice(text.indexOf("\njobs:\n") + "\njobs:\n".length)
    .split(/^(?= {2}[a-z0-9-]+:$)/m)
    .flatMap((block) => {
      const id = /^ {2}([a-z0-9-]+):$/m.exec(block)?.[1];
      return id === undefined ? [] : [[id, block] as const];
    }),
);
const job = (id: string) => jobs.get(id) ?? "";
const needsOf = (id: string) => {
  const block = job(id);
  const line = /^ {4}needs: \[?([^\]\n]+)\]?$/m.exec(block)?.[1];
  if (line !== undefined) return line.split(", ");
  const list = /^ {4}needs:\n((?: {6}- .+\n)+)/m.exec(block)?.[1] ?? "";
  return [...list.matchAll(/- (.+)/g)].map(([, id = ""]) => id);
};
const KNOWN = [...CONSTANT_JOBS, ...Object.values(CORE_JOBS), ...gatedJobs.map(([id]) => id)];

describe("the workflow ci.yml", () => {
  it("has the jobs of the tables, and its last job waits for every one", () => {
    expect([...jobs.keys()].sort()).toEqual([...KNOWN, VERDICT].sort());
    expect(needsOf(VERDICT).sort()).toEqual([...KNOWN].sort());
    expect(job(VERDICT)).toContain("    if: always()\n");
    expect(job(VERDICT)).toMatch(/NEEDS: \$\{\{ toJSON\(needs\) \}\}\n/);
  });

  it("goes on after no failure", () => {
    expect(text).not.toContain("continue-on-error");
  });

  it("runs the constant jobs always", () => {
    for (const id of CONSTANT_JOBS) expect(job(id), id).not.toMatch(/^ {4}if:/m);
  });

  it.each(gatedJobs)(
    "runs the parts of %s that the plan names, and records them at the end",
    (id, { usesCore, parts }) => {
      const planned = `fromJSON(needs.plan.outputs.plan).jobs['${id}']`;
      expect(job(id)).toMatch(/^ {4}if: \$\{\{ .+ \}\}$/m);
      expect(job(id)).toContain(`${planned}[0].id }}\n`);
      expect(job(id)).toContain(`        include: \${{ ${planned} }}\n`);
      // Without a condition of its own, which could record a failure.
      expect(job(id).split("record-pass")).toHaveLength(2);
      expect(job(id)).toMatch(
        /\n {6}- uses: \.\/\.github\/actions\/record-pass\n {8}with:\n {10}pass: \$\{\{ matrix\.pass \}\}\n(\n( {2}#.*\n\n)?)?$/,
      );
      const systems = usesCore ? new Set(parts.map(({ system }) => CORE_JOBS[system])) : [];
      expect(needsOf(id)).toEqual(["plan", ...systems]);
      expect(job(id).includes("uses: ./.github/actions/core\n")).toBe(usesCore);
      // One of two needed jobs may be left out: then only a failure keeps this one from running.
      if (needsOf(id).length > 2) expect(job(id)).toContain("if: ${{ !failure() && !cancelled() && ");
    },
  );
});
