import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { until } from "./until.ts";

const run = promisify(execFile);

export function isRunning(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function untilGone(pid: number): Promise<void> {
  await until(
    () => isRunning(pid),
    (running) => !running,
    { timeout: 10_000 },
  );
}

/** Kills the process unless it has just ended, and waits until it is gone. */
export async function killAndWait(pid: number): Promise<void> {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // A worker whose server is gone may have noticed it.
  }
  await untilGone(pid);
}

/** The worker process of a job, which every core tells its job in the command line. */
export async function workerOf(jobId: string): Promise<number> {
  const [pid] = await processesWith(`--fdash-job=${jobId}`);
  if (pid === undefined) throw new Error(`No worker runs the job ${jobId}`);
  return pid;
}

/** The processes with an argument that begins so. */
export function processesWith(argument: string): Promise<number[]> {
  return process.platform === "win32" ? findOnWindows(argument) : findOnLinux(argument);
}

async function findOnLinux(argument: string): Promise<number[]> {
  const found: number[] = [];
  for (const name of await readdir("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    // A process may end meanwhile.
    const commandLine = await readFile(`/proc/${name}/cmdline`, "utf8").catch(() => "");
    if (commandLine.split("\0").some((each) => each.startsWith(argument))) found.push(Number(name));
  }
  return found;
}

async function findOnWindows(argument: string): Promise<number[]> {
  const { stdout } =
    await powershell(`Get-CimInstance Win32_Process -Filter "CommandLine LIKE '%${argument}%'" |
  Where-Object ProcessId -ne $PID | ForEach-Object ProcessId`);
  return stdout.split(/\s+/).filter(Boolean).map(Number);
}

/** Suspends every thread of a process; 0x0800 is PROCESS_SUSPEND_RESUME. A failure is an exit code. */
const suspendOnWindows = (pid: number) => `
$ErrorActionPreference = 'Stop'
$api = Add-Type -PassThru -Namespace Fdash -Name Freeze -MemberDefinition '
[DllImport("kernel32.dll")] public static extern System.IntPtr OpenProcess(int access, bool inherit, int pid);
[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(System.IntPtr process);'
exit $api::NtSuspendProcess($api::OpenProcess(0x0800, $false, ${pid}))`;

/** Makes a process hang without ending it, as a worker stuck in a call does (Windows has no SIGSTOP). */
export async function freeze(pid: number): Promise<void> {
  if (process.platform === "win32") await powershell(suspendOnWindows(pid));
  else process.kill(pid, "SIGSTOP");
}

/** Encoded, so the quotes of the script survive the command line. */
function powershell(script: string) {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  // The full path: Windows looks for a bare name in the current directory first.
  const program = join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32/WindowsPowerShell/v1.0/powershell.exe",
  );
  return run(program, ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded]);
}
