import { type ProcessTree, type TreeSnapshot, treeCpuMs } from "./process-tree.ts";
import type { CpuReport, MemoryReport, MemorySnapshot } from "./result-schema.ts";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Memory of one snapshot, in total and per role. */
export function memoryOf(snapshot: TreeSnapshot): MemorySnapshot {
  const byRole: Record<string, { pssKiB: number; rssKiB: number; processes: number }> = {};
  for (const process of snapshot.processes) {
    const role = byRole[process.role] ?? { pssKiB: 0, rssKiB: 0, processes: 0 };
    byRole[process.role] = role;
    role.pssKiB += process.pssKiB;
    role.rssKiB += process.rssKiB;
    role.processes += 1;
  }
  return {
    pssKiB: snapshot.processes.reduce((sum, process) => sum + process.pssKiB, 0),
    rssKiB: snapshot.processes.reduce((sum, process) => sum + process.rssKiB, 0),
    processes: snapshot.processes.length,
    byRole,
  };
}

/** The largest total and, per role, the largest values seen in any snapshot. */
function peakOf(snapshots: readonly MemorySnapshot[]): MemorySnapshot {
  let pssKiB = 0;
  let rssKiB = 0;
  let processes = 0;
  const byRole: Record<string, { pssKiB: number; rssKiB: number; processes: number }> = {};
  for (const snapshot of snapshots) {
    pssKiB = Math.max(pssKiB, snapshot.pssKiB);
    rssKiB = Math.max(rssKiB, snapshot.rssKiB);
    processes = Math.max(processes, snapshot.processes);
    for (const [name, role] of Object.entries(snapshot.byRole)) {
      const current = byRole[name] ?? { pssKiB: 0, rssKiB: 0, processes: 0 };
      byRole[name] = current;
      current.pssKiB = Math.max(current.pssKiB, role.pssKiB);
      current.rssKiB = Math.max(current.rssKiB, role.rssKiB);
      current.processes = Math.max(current.processes, role.processes);
    }
  }
  return { pssKiB, rssKiB, processes, byRole };
}

/**
 * Samples the core's process tree while one scenario runs (every `intervalMs`): memory idle before,
 * peak during and one second after, and CPU time of the whole tree, of the main process and per role.
 */
export class ResourceMonitor {
  readonly #tree: ProcessTree;
  readonly #intervalMs: number;
  #snapshots: TreeSnapshot[] = [];
  #first: TreeSnapshot | undefined;
  #running = false;
  #loop: Promise<void> | undefined;

  constructor(tree: ProcessTree, intervalMs = 100) {
    this.#tree = tree;
    this.#intervalMs = intervalMs;
  }

  async start(): Promise<void> {
    this.#first = await this.#tree.snapshot();
    this.#snapshots = [this.#first];
    this.#running = true;
    this.#loop = this.#sampleLoop();
  }

  async #sampleLoop(): Promise<void> {
    while (this.#running) {
      await sleep(this.#intervalMs);
      if (!this.#running) break;
      this.#snapshots.push(await this.#tree.snapshot());
    }
  }

  async stop(settleMs = 1000): Promise<{ memory: MemoryReport; cpu: CpuReport }> {
    this.#running = false;
    await this.#loop;
    const ended = await this.#tree.snapshot();
    this.#snapshots.push(ended);
    await sleep(settleMs);
    const after = await this.#tree.snapshot();
    const first = this.#first ?? after;
    const memory: MemoryReport = {
      idle: memoryOf(first),
      peak: peakOf(this.#snapshots.map(memoryOf)),
      after: memoryOf(after),
      samples: this.#snapshots.length,
    };
    return { memory, cpu: this.#cpu(first, ended) };
  }

  #cpu(first: TreeSnapshot, ended: TreeSnapshot): CpuReport {
    const server = (snapshot: TreeSnapshot) =>
      snapshot.processes.find((process) => process.pid === this.#tree.rootPid)?.cpuMs ?? 0;
    // Per role: each pid's last value minus its value when first seen (0 for a process started later).
    const start = new Map<number, number>(first.processes.map((process) => [process.pid, process.cpuMs]));
    const last = new Map<number, { role: string; cpuMs: number }>();
    for (const snapshot of this.#snapshots) {
      for (const process of snapshot.processes) last.set(process.pid, process);
    }
    const byRoleMs: Record<string, number> = {};
    for (const [pid, process] of last) {
      byRoleMs[process.role] = (byRoleMs[process.role] ?? 0) + process.cpuMs - (start.get(pid) ?? 0);
    }
    return {
      totalMs: treeCpuMs(ended) - treeCpuMs(first),
      serverMs: server(ended) - server(first),
      byRoleMs,
    };
  }
}
