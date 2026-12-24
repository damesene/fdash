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

/**
 * A shell that forks a child and lets it start its program only when it is told to: until then the
 * child is where every new process is for a moment, between fork and exec.
 */
const SLOW_START = `
  exec 3<&0
  (echo forked; read go <&3; exec "$0" -e "console.log('started'); setInterval(() => {}, 1000)" -- "$JOB") &
  wait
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

  it("names a child it first saw between fork and exec by the program the child then started", async () => {
    const parent = spawn("sh", ["-c", SLOW_START, process.execPath], {
      stdio: ["pipe", "pipe", "inherit"],
      detached: true,
      env: { ...process.env, JOB: "--fdash-job=1" },
    });
    if (parent.pid === undefined) throw new Error("the process did not start");
    try {
      await once(parent.stdout, "data");
      const tree = await openLinuxSampler().track(parent.pid);
      const forked = (await tree.snapshot()).processes;
      expect(forked.map(({ role }) => role)).toEqual(["server", "starting-or-exiting"]);

      parent.stdin.write("go\n");
      await once(parent.stdout, "data");
      const started = (await tree.snapshot()).processes;
      expect(started.map(({ role }) => role)).toEqual(["server", "worker"]);
      expect(started[1]?.pid).toBe(forked[1]?.pid);
    } finally {
      process.kill(-parent.pid, "SIGKILL");
    }
  });
});
