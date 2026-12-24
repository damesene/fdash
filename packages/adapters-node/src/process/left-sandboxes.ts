import { processCommandLines } from "./process-command-lines.ts";
import { isChildOf } from "./process-parent.ts";

const WORKER_ARG = "--fdash-sandbox-of=";

/** Whose sandbox a process is, for its command line: the job, and the process id of its worker. */
export function sandboxArgument(jobId: string, workerPid: number = process.pid): string {
  return `${WORKER_ARG}${jobId}:${workerPid}`;
}

/**
 * Kills the plugin sandboxes of a worker that ended without them, and answers their process ids. A worker
 * ends its sandboxes itself, but not when it was killed or ran out of memory, and a sandbox in an endless
 * loop never hears that its link has gone.
 *
 * Never the group of the worker: its number is free again once nobody is left in it, and may be another
 * one's. A sandbox is killed alone, when it was started for this job by this worker and its parent is no
 * longer that worker. One whose parent cannot be read is left alone (always, except on Linux; on Windows
 * the system ends the sandboxes with their worker).
 */
export async function killLeftSandboxes(
  sandboxEntry: string,
  jobId: string,
  workerPid: number,
): Promise<number[]> {
  if (process.platform !== "linux") return [];
  const argument = sandboxArgument(jobId, workerPid);
  const killed: number[] = [];
  for (const { pid, args } of await processCommandLines()) {
    if (!args.includes(sandboxEntry) || !args.includes(argument)) continue;
    if ((await isChildOf(pid, workerPid)) !== false) continue;
    try {
      process.kill(pid, "SIGKILL");
      killed.push(pid);
    } catch {
      // It has ended meanwhile.
    }
  }
  return killed;
}
