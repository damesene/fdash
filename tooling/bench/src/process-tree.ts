import { basename } from "node:path";
import type { MemoryFigures } from "./memory-measures.ts";

/** One process of the core: the main process or a descendant (job worker, plugin host, plugin sandbox). */
export interface ProcessSample {
  readonly pid: number;
  readonly ppid: number;
  readonly role: string;
  readonly memory: MemoryFigures;
  /** User plus system CPU time of the process itself, in milliseconds. */
  readonly cpuMs: number;
}

export interface TreeSnapshot {
  readonly processes: readonly ProcessSample[];
  /** CPU time of the whole tree in milliseconds, processes that have ended included. */
  readonly totalCpuMs: number;
}

/** The process tree below one root process; every call reads it afresh. */
export interface ProcessTree {
  readonly rootPid: number;
  snapshot(): Promise<TreeSnapshot>;
}

/** Reads process trees the way one operating system offers it (`openProcessSampler`). */
export interface ProcessSampler {
  /** Follows the tree of one core; a sampler follows one core at a time. */
  track(rootPid: number): Promise<ProcessTree>;
  close(): Promise<void>;
}

/**
 * The role of a process, from its command line: the main process is `server`; the Node core's job
 * workers and plugin processes are named by their entry, a worker that is the server's own executable
 * by the argument every core gives a worker, a plugin process of another program likewise; anything else by its executable. A process
 * without a command line of its own (between fork and exec, or ending) is `starting-or-exiting`.
 */
export function classifyRole(isRoot: boolean, commandLine: readonly string[], parentRole: string): string {
  if (isRoot) return "server";
  if (commandLine.length === 0) return "starting-or-exiting";
  const text = commandLine.join(" ");
  if (/worker[/\\](dist|src)[/\\]main\./.test(text) || /(^|[\s"])--fdash-job=/.test(text)) return "worker";
  if (/plugin-host[/\\](dist|src)[/\\]main\./.test(text) || /(^|[\s"])--fdash-plugin=/.test(text)) {
    return parentRole === "worker" ? "plugin-sandbox" : "plugin-host";
  }
  return basename(commandLine[0] ?? "unknown") || "unknown";
}
