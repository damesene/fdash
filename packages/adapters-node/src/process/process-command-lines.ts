import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { splitWindowsCommandLine } from "./windows-command-line.ts";
import { windowsSystemTool } from "./windows-system-tool.ts";

/** A running process and its arguments, the program first. */
export interface ProcessCommandLine {
  readonly pid: number;
  readonly args: readonly string[];
}

/** UTF-8 output, and an array also for one process; processes of other users have no command line. */
const WINDOWS_QUERY =
  "[Console]::OutputEncoding = [Text.Encoding]::UTF8; " +
  "ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process | " +
  "Where-Object CommandLine | ForEach-Object { @{ pid = $_.ProcessId; line = $_.CommandLine } })";

/**
 * The running processes this user can see, without this one: on Linux from `/proc`, on Windows from
 * CIM through PowerShell, elsewhere none. Never throws; a reading that fails has no processes.
 */
export async function processCommandLines(
  platform: NodeJS.Platform = process.platform,
): Promise<ProcessCommandLine[]> {
  try {
    const found = platform === "linux" ? await fromProc() : platform === "win32" ? await fromCim() : [];
    return found.filter(({ pid }) => pid !== process.pid);
  } catch {
    return [];
  }
}

async function fromProc(): Promise<ProcessCommandLine[]> {
  const found: ProcessCommandLine[] = [];
  for (const name of await readdir("/proc")) {
    if (!/^[0-9]+$/.test(name)) continue;
    try {
      const cmdline = await readFile(`/proc/${name}/cmdline`, "utf8");
      found.push({ pid: Number(name), args: cmdline.split("\0") });
    } catch {
      // The process has ended meanwhile.
    }
  }
  return found;
}

async function fromCim(): Promise<ProcessCommandLine[]> {
  const { stdout } = await promisify(execFile)(
    windowsSystemTool("WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_QUERY],
    { timeout: 15_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
  );
  const rows = JSON.parse(stdout) as readonly { readonly pid: number; readonly line: string }[];
  return rows.map(({ pid, line }) => ({ pid, args: splitWindowsCommandLine(line) }));
}
