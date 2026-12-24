import { spawn } from "node:child_process";
import { once } from "node:events";
import { describe, expect, it } from "vitest";
import { openLinuxSampler } from "./linux-process-tree.ts";

/** A process that starts a child on another thread than its main one, as a server with a thread pool does. */
const PARENT = `
  const { Worker } = require("node:worker_threads");
  new Worker(\`
    const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "--", "--fdash-job=1"]);
    child.once("spawn", () => require("node:fs").writeSync(1, "started"));
  \`, { eval: true });
`;

describe.runIf(process.platform === "linux")("the process tree on Linux", () => {
  it("holds a child that another thread than the main one started", async () => {
    const parent = spawn(process.execPath, ["-e", PARENT], {
      stdio: ["ignore", "pipe", "inherit"],
      detached: true,
    });
    if (parent.pid === undefined) throw new Error("the process did not start");
    try {
      await once(parent.stdout, "data");
      const tree = await openLinuxSampler().track(parent.pid);
      expect((await tree.snapshot()).processes.map(({ role }) => role)).toEqual(["server", "worker"]);
    } finally {
      process.kill(-parent.pid, "SIGKILL");
    }
  });
});
