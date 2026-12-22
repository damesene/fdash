/**
 * A server process for the restart test of the isolation suite: it starts a copy whose target
 * exists, waits until the job asks, prints the job id as one JSON line, and then waits to be
 * killed. Run with `node --conditions=@fdash-app/source isolation-server.ts <dir>`.
 */
import { OWNER_IDENTITY, unwrap, VfsPath } from "@fdash-app/domain";
import { createIsolationCore, untilStatus } from "./isolation-core.ts";

const dir = process.argv[2];
if (dir === undefined) throw new Error("Usage: isolation-server.ts <dir>");
const { core } = await createIsolationCore(dir);
const stored = unwrap(
  await core.useCases.preparePlan.execute(OWNER_IDENTITY, {
    kind: "copy",
    sources: [unwrap(VfsPath.parseText("/media/docs/a.txt"))],
    targetDir: unwrap(VfsPath.parseText("/media/out")),
    conflictPolicy: "ask",
  }),
);
const submitted = unwrap(await core.useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id));
await untilStatus(core, submitted.job.id, ["waitingInput"]);
process.stdout.write(`${JSON.stringify({ jobId: submitted.job.id })}\n`);
setInterval(() => undefined, 60_000);
