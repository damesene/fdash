import { execFile } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { promisify } from "node:util";
import { parseTree } from "./content-hash.ts";
import { makePlan, type Plan, planSummary } from "./plan.ts";
import { parseEntries, provesPass } from "./records.ts";
import { type JobResults, verdictProblems } from "./verdict.ts";

const USAGE =
  "Usage: node tooling/ci/src/cli.ts plan | verdict (in the workflow ci.yml, which sets the variables)";

function variable(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
}

/** Asks GitHub for a record. Without an answer the part runs, which is always right. */
async function hasPassed(key: string): Promise<boolean> {
  const url = `${variable("GITHUB_API_URL")}/repos/${variable("GITHUB_REPOSITORY")}/actions/caches`;
  try {
    const response = await fetch(`${url}?${new URLSearchParams({ key, per_page: "100" })}`, {
      headers: { authorization: `Bearer ${variable("GH_TOKEN")}`, accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return provesPass(parseEntries(await response.json()), key);
  } catch (error) {
    console.log(`::warning::No answer about ${key}, so it runs: ${String(error)}`);
    return false;
  }
}

async function plan(): Promise<void> {
  // The commit and not the folder: this is what every job checks out.
  const listed = await promisify(execFile)("git", ["ls-tree", "-r", "-z", "HEAD"], { maxBuffer: 1 << 26 });
  const made = await makePlan(
    parseTree(listed.stdout),
    { Linux: variable("LINUX_IMAGE"), Windows: variable("WINDOWS_IMAGE") },
    { name: variable("GITHUB_EVENT_NAME"), ref: variable("GITHUB_REF") },
    hasPassed,
  );
  await appendFile(variable("GITHUB_OUTPUT"), `plan=${JSON.stringify(made)}\n`);
  const summary = planSummary(made);
  await appendFile(variable("GITHUB_STEP_SUMMARY"), summary);
  console.log(summary);
}

function verdict(): void {
  const results = JSON.parse(variable("NEEDS")) as JobResults;
  // Empty when the job that plans failed.
  const text = process.env.PLAN ?? "";
  const problems = verdictProblems(results, text === "" ? undefined : (JSON.parse(text) as Plan));
  for (const problem of problems) console.log(`::error::${problem}`);
  if (problems.length > 0) process.exitCode = 1;
  else console.log("Every job passed, now or before with the same content");
}

const [command] = process.argv.slice(2);
if (command === "plan") await plan();
else if (command === "verdict") verdict();
else {
  console.error(USAGE);
  process.exitCode = 64;
}
