import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { windowsSystemTool } from "./windows-system-tool.ts";

/**
 * The resident set size of a process in bytes, read now (ADR-0034 follow-up d): on Linux from
 * `/proc/<pid>/status` (`VmRSS`), on other POSIX systems (macOS, the BSDs) from `ps -o rss=`, on
 * Windows from `tasklist` (the working set). `undefined` when there is no reading (the process is gone, the platform has
 * none, anything failed); never throws.
 */
export async function processResidentBytes(
  pid: number,
  platform: NodeJS.Platform = process.platform,
): Promise<number | undefined> {
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  try {
    if (platform === "linux") return kibibytes(statusRss(await readFile(`/proc/${pid}/status`, "utf8")));
    if (platform === "win32") return kibibytes(tasklistKib(await output(...tasklistCommand(pid))));
    return kibibytes((await output("ps", ["-o", "rss=", "-p", String(pid)])).trim());
  } catch {
    return undefined;
  }
}

/** The `VmRSS:  123456 kB` line of `/proc/<pid>/status`, in KiB. */
function statusRss(status: string): string | undefined {
  return /^VmRSS:\s*(\d+)\s*kB$/m.exec(status)?.[1];
}

function tasklistCommand(pid: number): [string, string[]] {
  return [windowsSystemTool("tasklist.exe"), ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]];
}

/** The last column of `"node.exe","42","Console","1","123,456 K"`; its separators follow the locale. */
function tasklistKib(csv: string): string | undefined {
  return /"([^"]*)"\s*$/.exec(csv)?.[1]?.replace(/\D/g, "");
}

function output(command: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 2_000, windowsHide: true }, (error, stdout) => {
      if (error === null) resolve(stdout);
      else reject(error);
    });
  });
}

function kibibytes(text: string | undefined): number | undefined {
  if (text === undefined || !/^\d+$/.test(text)) return undefined;
  return Number(text) * 1024;
}
