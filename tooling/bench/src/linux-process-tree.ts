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
  /** Between fork and exec: its command line and its memory are still its parent's. */
  readonly starting: boolean;
  /** CPU time of its children that ended and were reaped, in milliseconds. */
  readonly reapedChildrenCpuMs: number;
}

interface StatFields {
  readonly ppid: number;
  /** Forked, and has not run a program of its own yet. */
  readonly beforeExec: boolean;
  readonly cpuTicks: number;
  readonly childTicks: number;
  readonly startTicks: string;
}

/**
 * `PF_FORKNOEXEC` of the kernel's process flags: set by fork, cleared by exec. A better sign than a
 * command line equal to the parent's, which a process may also really have.
 */
const FORKED_WITHOUT_EXEC = 0x40;

/** Readings of the tree in one sample at most, while a child is between fork and exec. */
const READINGS = 5;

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
    beforeExec: (number(6) & FORKED_WITHOUT_EXEC) !== 0,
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

  /**
   * Reads the tree again when it met a child between fork and exec. That takes a moment, in which the
   * parent's memory shows up in the child too: whole (posix_spawn) or as its half (fork).
   */
  async snapshot(): Promise<TreeSnapshot> {
    for (let reading = 1; ; reading += 1) {
      const { starting, ...snapshot } = await this.#read();
      if (!starting || reading === READINGS) return snapshot;
    }
  }

  async #read(): Promise<TreeSnapshot & { readonly starting: boolean }> {
    let starting = false;
    const processes: ProcessSample[] = [];
    let totalCpuMs = 0;
    const queue: Array<{ pid: number; parentRole: string }> = [{ pid: this.#rootPid, parentRole: "" }];
    while (queue.length > 0) {
      const next = queue.shift();
      if (next === undefined) break;
      const sample = await this.#sample(next.pid, next.parentRole);
      if (sample === undefined) continue;
      processes.push(sample.process);
      starting ||= sample.starting;
      totalCpuMs += sample.process.cpuMs + sample.reapedChildrenCpuMs;
      for (const child of await this.#children(next.pid))
        queue.push({ pid: child, parentRole: sample.process.role });
    }
    return { processes, totalCpuMs, starting };
  }

  async #sample(pid: number, parentRole: string): Promise<LinuxSample | undefined> {
    const statText = await readText(`/proc/${pid}/stat`);
    const stat = statText === undefined ? undefined : parseStat(statText);
    if (stat === undefined) return undefined;
    // The parent's command line is not kept: exec changes it, but neither the pid nor the start time.
    const starting = stat.beforeExec && pid !== this.#rootPid;
    const commandLine = starting ? [] : await this.#commandLine(pid, stat.startTicks);
    return {
      process: {
        pid,
        ppid: stat.ppid,
        role: classifyRole(pid === this.#rootPid, commandLine, parentRole),
        memory: parseRollup(await readText(`/proc/${pid}/smaps_rollup`)),
        cpuMs: stat.cpuTicks * this.#msPerTick,
      },
      starting,
      reapedChildrenCpuMs: stat.childTicks * this.#msPerTick,
    };
  }

  async #commandLine(pid: number, startTicks: string): Promise<readonly string[]> {
    const key = `${pid}:${startTicks}`;
    const known = this.#commandLines.get(key);
    if (known !== undefined) return known;
    const raw = (await readText(`/proc/${pid}/cmdline`)) ?? "";
    const commandLine = raw.split("\0").filter((part) => part !== "");
    // Empty while a process starts or ends: read it again next time instead of keeping it.
    if (commandLine.length > 0) this.#commandLines.set(key, commandLine);
    return commandLine;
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
