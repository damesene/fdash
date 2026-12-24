import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import {
  type ListedProcess,
  linuxProcess,
  windowsProcesses,
  withDescendants,
} from "../../tooling/bench/src/process-descendants.ts";

function powershell(command: string): string {
  const options = { encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024 } as const;
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], options);
}

/**
 * What runs now, for the specs that end a process of the desktop app and look at what is left (Linux from
 * `/proc`, Windows through PowerShell).
 */
function allProcesses(): ListedProcess[] {
  if (process.platform === "win32") {
    // In steps of 100 ns since 1601, in UTC: a change of the clock's zone does not turn the order around.
    const list =
      'Get-CimInstance Win32_Process | ForEach-Object { $c = $_.CreationDate; if ($c) { $c = $c.ToFileTimeUtc() }; "$($_.ProcessId) $($_.ParentProcessId) $c" }';
    return windowsProcesses(powershell(list));
  }
  return readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .flatMap((name) => {
      try {
        return linuxProcess(Number(name), readFileSync(`/proc/${name}/stat`, "utf8")) ?? [];
      } catch {
        return []; // It has ended meanwhile.
      }
    });
}

/** `pid` and everything it has started, directly or not, that still runs. */
export function processTree(pid: number): number[] {
  return withDescendants(allProcesses(), pid);
}

/** The program file that process `pid` runs, empty when it has ended meanwhile. */
function programOf(pid: number): string {
  if (process.platform !== "win32") {
    try {
      return readlinkSync(`/proc/${pid}/exe`);
    } catch {
      return "";
    }
  }
  return powershell(`(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").ExecutablePath`).trim();
}

/** The program files of what `pid` has started, each once, without the console host Windows adds to each. */
export function programsStartedBy(pid: number): string[] {
  const programs = processTree(pid).slice(1).map(programOf);
  return [...new Set(programs)].filter((program) => !program.endsWith("\\conhost.exe"));
}

/** Which of `pids` still run. */
export function stillRunning(pids: readonly number[]): number[] {
  const running = new Set(allProcesses().map(({ pid }) => pid));
  return pids.filter((pid) => running.has(pid));
}

/** The TCP ports on which one of `pids` listens. */
export function listeningPorts(pids: readonly number[]): string[] {
  if (process.platform === "win32") {
    const list =
      'Get-NetTCPConnection -State Listen | ForEach-Object { "$($_.OwningProcess) $($_.LocalPort)" }';
    const listening = powershell(list).split(/\r?\n/);
    return listening.filter((line) => pids.includes(Number(line.split(" ")[0])));
  }
  const sockets = new Set(
    pids.flatMap((pid) => {
      const folder = `/proc/${pid}/fd`;
      return readdirSync(folder).flatMap((fd) => {
        try {
          return [/^socket:\[(\d+)\]$/.exec(readlinkSync(`${folder}/${fd}`))?.[1] ?? ""];
        } catch {
          return []; // It was closed meanwhile.
        }
      });
    }),
  );
  // Local address, state (0A: listening) and inode of every TCP socket.
  return ["tcp", "tcp6"]
    .flatMap((name) => readFileSync(`/proc/net/${name}`, "utf8").split("\n").slice(1))
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields[3] === "0A" && sockets.has(fields[9] ?? "none"))
    .map((fields) => fields[1] ?? "");
}
