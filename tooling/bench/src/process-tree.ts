import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { basename } from "node:path";

/**
 * The core's processes as Linux shows them in `/proc`: the main process started by the suite and
 * every descendant (job workers, plugin hosts, plugin sandboxes). Only Linux has `/proc` with
 * `smaps_rollup`; elsewhere `isSupported()` is false and memory is reported as unsupported.
 */
export interface ProcessSample {
  readonly pid: number;
  readonly ppid: number;
  readonly role: string;
  readonly pssKiB: number;
  readonly rssKiB: number;
  /** User plus system CPU time of the process itself, in milliseconds. */
  readonly cpuMs: number;
  /** CPU time of its children that ended and were reaped, in milliseconds. */
  readonly reapedChildrenCpuMs: number;
}

export interface TreeSnapshot {
  readonly atMs: number;
  readonly processes: readonly ProcessSample[];
}

interface StatFields {
  readonly ppid: number;
  readonly cpuTicks: number;
  readonly childTicks: number;
  readonly startTicks: string;
}

export function isProcSupported(): boolean {
  return process.platform === "linux";
}

function clockTicksPerSecond(): number {
  try {
    const value = Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).trim());
    return Number.isFinite(value) && value > 0 ? value : 100;
  } catch {
    return 100;
  }
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

/** `/proc/<pid>/stat`: the fields after the command name, which may itself hold spaces. */
function parseStat(text: string): StatFields | undefined {
  const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
  const number = (index: number): number => Number(fields[index] ?? Number.NaN);
  const ppid = number(1);
  if (!Number.isFinite(ppid)) return undefined;
  return {
    ppid,
    cpuTicks: number(11) + number(12),
    childTicks: number(13) + number(14),
    startTicks: fields[19] ?? "",
  };
}

function parseRollup(text: string | undefined): { pssKiB: number; rssKiB: number } {
  const field = (name: string): number => {
    const match = new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(text ?? "");
    return match?.[1] === undefined ? 0 : Number(match[1]);
  };
  return { pssKiB: field("Pss"), rssKiB: field("Rss") };
}

/**
 * The role of a process, from its command line: the main process is `server`; the Node core's job
 * workers and plugin processes are named by their entry; anything else by its executable. A process
 * without a command line (between fork and exec, or ending) is `starting-or-exiting`.
 */
export function classifyRole(isRoot: boolean, commandLine: readonly string[], parentRole: string): string {
  if (isRoot) return "server";
  if (commandLine.length === 0) return "starting-or-exiting";
  const text = commandLine.join(" ");
  if (/worker[/\\](dist|src)[/\\]main\./.test(text)) return "worker";
  if (/plugin-host[/\\](dist|src)[/\\]main\./.test(text)) {
    return parentRole === "worker" ? "plugin-sandbox" : "plugin-host";
  }
  return basename(commandLine[0] ?? "unknown") || "unknown";
}

/** Reads the process tree below one root process, every call a fresh snapshot. */
export class ProcessTree {
  readonly #rootPid: number;
  readonly #msPerTick = 1000 / clockTicksPerSecond();
  /** Command lines by pid and start time (a pid can be reused). */
  readonly #commandLines = new Map<string, readonly string[]>();

  constructor(rootPid: number) {
    this.#rootPid = rootPid;
  }

  get rootPid(): number {
    return this.#rootPid;
  }

  async snapshot(): Promise<TreeSnapshot> {
    const processes: ProcessSample[] = [];
    const queue: Array<{ pid: number; parentRole: string }> = [{ pid: this.#rootPid, parentRole: "" }];
    while (queue.length > 0) {
      const next = queue.shift();
      if (next === undefined) break;
      const sample = await this.#sample(next.pid, next.parentRole);
      if (sample === undefined) continue;
      processes.push(sample);
      for (const child of await this.#children(next.pid)) queue.push({ pid: child, parentRole: sample.role });
    }
    return { atMs: performance.now(), processes };
  }

  async #sample(pid: number, parentRole: string): Promise<ProcessSample | undefined> {
    const statText = await readText(`/proc/${pid}/stat`);
    const stat = statText === undefined ? undefined : parseStat(statText);
    if (stat === undefined) return undefined;
    const key = `${pid}:${stat.startTicks}`;
    let commandLine = this.#commandLines.get(key);
    if (commandLine === undefined) {
      const raw = (await readText(`/proc/${pid}/cmdline`)) ?? "";
      commandLine = raw.split("\0").filter((part) => part !== "");
      // Empty while a process starts or ends: read it again next time instead of keeping it.
      if (commandLine.length > 0) this.#commandLines.set(key, commandLine);
    }
    const memory = parseRollup(await readText(`/proc/${pid}/smaps_rollup`));
    return {
      pid,
      ppid: stat.ppid,
      role: classifyRole(pid === this.#rootPid, commandLine, parentRole),
      ...memory,
      cpuMs: stat.cpuTicks * this.#msPerTick,
      reapedChildrenCpuMs: stat.childTicks * this.#msPerTick,
    };
  }

  /** Direct children, from `task/<pid>/children` (or a scan of `/proc` where the kernel lacks it). */
  async #children(pid: number): Promise<number[]> {
    const listed = await readText(`/proc/${pid}/task/${pid}/children`);
    if (listed !== undefined) {
      return listed
        .split(" ")
        .filter((part) => part.trim() !== "")
        .map(Number);
    }
    const children: number[] = [];
    for (const name of await readdir("/proc").catch(() => [] as string[])) {
      if (!/^\d+$/.test(name)) continue;
      const text = await readText(`/proc/${name}/stat`);
      if (text !== undefined && parseStat(text)?.ppid === pid) children.push(Number(name));
    }
    return children;
  }
}

/** Total CPU time of a snapshot's tree: every live process plus everything already reaped. */
export function treeCpuMs(snapshot: TreeSnapshot): number {
  return snapshot.processes.reduce((sum, process) => sum + process.cpuMs + process.reapedChildrenCpuMs, 0);
}
