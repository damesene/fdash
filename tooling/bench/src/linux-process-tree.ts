import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import type { MemoryFigures } from "./memory-measures.ts";
import {
  classifyRole,
  type ProcessSample,
  type ProcessSampler,
  type ProcessTree,
  type TreeSnapshot,
} from "./process-tree.ts";

interface LinuxSample {
  readonly process: ProcessSample;
  /** CPU time of its children that ended and were reaped, in milliseconds. */
  readonly reapedChildrenCpuMs: number;
}

interface StatFields {
  readonly ppid: number;
  readonly cpuTicks: number;
  readonly childTicks: number;
  readonly startTicks: string;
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

function parseRollup(text: string | undefined): MemoryFigures {
  const field = (name: string): number => {
    const match = new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(text ?? "");
    return match?.[1] === undefined ? 0 : Number(match[1]);
  };
  return { pssKiB: field("Pss"), rssKiB: field("Rss") };
}

/** The process tree below one root process, from `/proc`. */
class ProcProcessTree implements ProcessTree {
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
    let totalCpuMs = 0;
    const queue: Array<{ pid: number; parentRole: string }> = [{ pid: this.#rootPid, parentRole: "" }];
    while (queue.length > 0) {
      const next = queue.shift();
      if (next === undefined) break;
      const sample = await this.#sample(next.pid, next.parentRole);
      if (sample === undefined) continue;
      processes.push(sample.process);
      totalCpuMs += sample.process.cpuMs + sample.reapedChildrenCpuMs;
      for (const child of await this.#children(next.pid))
        queue.push({ pid: child, parentRole: sample.process.role });
    }
    return { processes, totalCpuMs };
  }

  async #sample(pid: number, parentRole: string): Promise<LinuxSample | undefined> {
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
    return {
      process: {
        pid,
        ppid: stat.ppid,
        role: classifyRole(pid === this.#rootPid, commandLine, parentRole),
        memory: parseRollup(await readText(`/proc/${pid}/smaps_rollup`)),
        cpuMs: stat.cpuTicks * this.#msPerTick,
      },
      reapedChildrenCpuMs: stat.childTicks * this.#msPerTick,
    };
  }

  /**
   * Direct children, from `task/<thread>/children` of every thread (or a scan of `/proc` where the
   * kernel lacks it). The kernel lists a child under the thread that started it: Node starts them on
   * its main thread, a server with a thread pool on any.
   */
  async #children(pid: number): Promise<number[]> {
    const threads = await readdir(`/proc/${pid}/task`).catch(() => [] as string[]);
    const lists = await Promise.all(
      threads.map((thread) => readText(`/proc/${pid}/task/${thread}/children`)),
    );
    if (threads.length === 0 || lists.some((list) => list !== undefined)) {
      const listed = lists.flatMap((list) => (list ?? "").split(" "));
      return [...new Set(listed.filter((part) => part.trim() !== "").map(Number))];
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

/** Linux: `/proc` holds everything, so there is nothing to open or close. */
export function openLinuxSampler(): ProcessSampler {
  return {
    track: async (rootPid) => new ProcProcessTree(rootPid),
    close: async () => undefined,
  };
}
