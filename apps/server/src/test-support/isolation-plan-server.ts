/**
 * A server process for the resume tests of the isolation suite: it submits the plan of
 * `<dir>/plan.json` (its operations and conflict policy in wire form), prints the job id as one JSON
 * line as soon as the job was accepted, and runs until it is killed. Run with
 * `node --conditions=@fdash-app/source isolation-plan-server.ts <dir> [Node options of the worker]`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PlanSchema } from "@fdash-app/contracts";
import { planFromDto } from "@fdash-app/core-api/wire";
import { createPlanJob, type JobId, OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import { createIsolationCore } from "./isolation-core.ts";

const [dir, ...workerArgs] = process.argv.slice(2);
if (dir === undefined) throw new Error("Usage: isolation-plan-server.ts <dir>");
const plan = unwrap(planFromDto(PlanSchema.parse(JSON.parse(readFileSync(join(dir, "plan.json"), "utf8")))));
const { core } = await createIsolationCore(dir, { extraRoots: ["other"], workerArgs });
const job = createPlanJob({
  id: `job-${randomUUID()}` as JobId,
  ownerId: OWNER_IDENTITY.id,
  plan,
  now: Date.now(),
});
unwrap(await core.coordinator.submit(job));
process.stdout.write(`${JSON.stringify({ jobId: job.id })}\n`);
setInterval(() => undefined, 60_000);
