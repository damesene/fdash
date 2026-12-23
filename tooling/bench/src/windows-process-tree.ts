import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { classifyRole, type ProcessSample, type ProcessSampler, type TreeSnapshot } from "./process-tree.ts";

const SCRIPT = fileURLToPath(new URL("../windows/process-sampler.ps1", import.meta.url));

const WindowsSampleSchema = z.object({
  /** From the job object: every member's time, ended ones included. */
  totalCpuMs: z.number(),
  processes: z.array(
    z.object({
      pid: z.int(),
      ppid: z.int(),
      image: z.string(),
      commandLine: z.string(),
      cpuMs: z.number(),
      privateWorkingSetKiB: z.number(),
      privateBytesKiB: z.number(),
    }),
  ),
});
export type WindowsSample = z.infer<typeof WindowsSampleSchema>;

/** A sample of the helper script as a snapshot: roles need the parents' roles first. */
export function windowsSnapshot(rootPid: number, sample: WindowsSample): TreeSnapshot {
  const byPid = new Map(sample.processes.map((process) => [process.pid, process]));
  const roles = new Map<number, string>();
  const roleOf = (pid: number): string => {
    const known = roles.get(pid);
    if (known !== undefined) return known;
    const process = byPid.get(pid);
    if (process === undefined) return "";
    // Set before the parent is asked: a reused pid could make a circle of parents.
    roles.set(pid, "");
    const isRoot = pid === rootPid;
    const commandLine = process.commandLine === "" ? [] : [process.image, process.commandLine];
    const role = classifyRole(isRoot, commandLine, isRoot ? "" : roleOf(process.ppid));
    roles.set(pid, role);
    return role;
  };
  return {
    totalCpuMs: sample.totalCpuMs,
    processes: sample.processes.map(
      ({ pid, ppid, cpuMs, privateWorkingSetKiB, privateBytesKiB }): ProcessSample => ({
        pid,
        ppid,
        role: roleOf(pid),
        memory: { privateWorkingSetKiB, privateBytesKiB },
        cpuMs,
      }),
    ),
  };
}

/**
 * Windows: one helper process (`windows/process-sampler.ps1`) for the whole run, asked line by line,
 * because starting PowerShell for every sample would take longer than the time between samples. It
 * is opened before the first core starts, so it does not disturb a cold start.
 */
export async function openWindowsSampler(): Promise<ProcessSampler> {
  // The full path: Windows looks for a bare name in the current directory first.
  const powershell = join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32/WindowsPowerShell/v1.0/powershell.exe",
  );
  const helper = spawn(
    powershell,
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT],
    { stdio: ["pipe", "pipe", "inherit"], windowsHide: true },
  );
  const exited = once(helper, "exit");
  // A helper that ended answers nothing more: the reader below reports it.
  helper.stdin.on("error", () => undefined);
  const lines = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
  const answer = async (): Promise<unknown> => {
    const line = await lines.next();
    if (line.done === true) throw new Error("the process sampler ended");
    const value: unknown = JSON.parse(line.value);
    const failure = z.object({ error: z.string() }).safeParse(value);
    if (failure.success) throw new Error(`the process sampler failed: ${failure.data.error}`);
    return value;
  };
  // Questions are answered in order; one at a time keeps every answer with its question.
  let last: Promise<unknown> = answer();
  const ask = (question: string): Promise<unknown> => {
    const next = last
      .catch(() => undefined)
      .then(() => {
        helper.stdin.write(`${question}\n`);
        return answer();
      });
    last = next;
    return next;
  };
  await last;
  return {
    track: async (rootPid) => {
      await ask(`track ${rootPid}`);
      return {
        rootPid,
        snapshot: async () => windowsSnapshot(rootPid, WindowsSampleSchema.parse(await ask("sample"))),
      };
    },
    close: async () => {
      helper.stdin.end();
      await exited;
    },
  };
}
