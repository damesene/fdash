import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";

/**
 * The resident set size of a process in bytes, read now (ADR-0034 follow-up d): on Linux from
 * `/proc/<pid>/status` (`VmRSS`), on other POSIX systems (macOS, the BSDs) from `ps -o rss=`, on
 * Windows not at all. `undefined` when there is no reading (the process is gone, the platform has
 * none, anything failed); never throws.
 */
export async function processResidentBytes(
  pid: number,
  platform: NodeJS.Platform = process.platform,
): Promise<number | undefined> {
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  try {
    if (platform === "linux") return kibibytes(statusRss(await readFile(`/proc/${pid}/status`, "utf8")));
    if (platform === "win32") return undefined;
    return kibibytes(await psRss(pid));
  } catch {
    return undefined;
  }
}

/** The `VmRSS:  123456 kB` line of `/proc/<pid>/status`, in KiB. */
function statusRss(status: string): string | undefined {
  return /^VmRSS:\s*(\d+)\s*kB$/m.exec(status)?.[1];
}

function psRss(pid: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("ps", ["-o", "rss=", "-p", String(pid)], { timeout: 2_000 }, (error, stdout) => {
      if (error === null) resolve(stdout.trim());
      else reject(error);
    });
  });
}

function kibibytes(text: string | undefined): number | undefined {
  if (text === undefined || !/^\d+$/.test(text)) return undefined;
  return Number(text) * 1024;
}
