import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { killLeftSandboxes, sandboxArgument } from "./left-sandboxes.ts";
import { processCommandLines } from "./process-command-lines.ts";

const BASE = fileURLToPath(new URL("../../../../.test-tmp/", import.meta.url));
/** A worker: starts a sandbox in its own group, given the argument without the worker's id. */
const WORKER = `
  const [entry, argument] = process.argv.slice(1);
  const sandbox = require("node:child_process").spawn(process.execPath, [entry, argument + process.pid], {
    stdio: "ignore",
  });
  console.log(sandbox.pid);
  setInterval(() => undefined, 60_000);
`;

// Elsewhere sandboxes end with their worker, or processes cannot be told apart.
describe.runIf(process.platform === "linux")("plugin sandboxes a killed worker leaves behind", () => {
  let dir: string;
  let entry: string;
  const workers: ChildProcess[] = [];

  beforeEach(async () => {
    await mkdir(BASE, { recursive: true });
    dir = await mkdtemp(join(BASE, "left-sandboxes-"));
    entry = join(dir, "sandbox.js");
    await writeFile(entry, "for (;;);");
  });

  afterEach(async () => {
    for (const worker of workers.splice(0)) worker.kill("SIGKILL");
    for (const pid of await running()) process.kill(pid, "SIGKILL");
    await rm(dir, { recursive: true, force: true });
  });

  const running = async () =>
    (await processCommandLines()).filter(({ args }) => args[1] === entry).map(({ pid }) => pid);

  const startWorker = async (jobId: string) => {
    const worker = spawn(process.execPath, ["-e", WORKER, entry, sandboxArgument(jobId, 0).slice(0, -1)], {
      stdio: ["ignore", "pipe", "inherit"],
      detached: true,
    });
    workers.push(worker);
    const [said] = (await once(worker.stdout, "data")) as [Buffer];
    await expect.poll(running).toContain(Number(String(said)));
    return { worker, pid: worker.pid ?? 0, sandbox: Number(String(said)) };
  };

  it("are killed, and only those of this worker and job", async () => {
    const left = await startWorker("job-1");
    const others = await startWorker("job-1");
    // The worker still runs, so its sandbox is its own business.
    expect(await killLeftSandboxes(entry, "job-1", left.pid)).toEqual([]);
    for (const { worker } of [left, others]) {
      worker.kill("SIGKILL");
      await once(worker, "exit");
    }
    expect(await killLeftSandboxes(join(dir, "another.js"), "job-1", left.pid)).toEqual([]);
    expect(await killLeftSandboxes(entry, "job-2", left.pid)).toEqual([]);
    expect(await killLeftSandboxes(entry, "job-1", left.pid)).toEqual([left.sandbox]);
    await expect.poll(running).toEqual([others.sandbox]);
  });
});
