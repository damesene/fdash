import { execFileSync } from "node:child_process";
import { arch, cpus, loadavg, release, totalmem, type, version } from "node:os";
import type { Machine } from "./result-schema.ts";

/** The machine a run was measured on (without the load after, which the caller adds at the end). */
export function describeMachine(freeDiskBytes: number | undefined): Machine {
  const processors = cpus();
  return {
    cpuModel: processors[0]?.model.trim() ?? "unknown",
    cores: processors.length,
    memoryMiB: Math.round(totalmem() / 1024 / 1024),
    os: `${type()} ${version()}`,
    kernel: release(),
    arch: arch(),
    node: process.version,
    loadAverageBefore: loadavg(),
    loadAverageAfter: [],
    ...(freeDiskBytes === undefined ? {} : { freeDiskMiB: Math.round(freeDiskBytes / 1024 / 1024) }),
  };
}

export function currentLoad(): number[] {
  return loadavg();
}

/** The repository's commit, when the suite runs from a git checkout. */
export function gitCommit(cwd: string): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd, encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
}
