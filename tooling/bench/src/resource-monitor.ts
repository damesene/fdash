import { combineFigures } from "./memory-measures.ts";
import type { ProcessTree, TreeSnapshot } from "./process-tree.ts";
import type { CpuReport, MemoryReport, MemorySnapshot } from "./result-schema.ts";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const sum = (x: number, y: number) => x + y;

/** Memory of one snapshot, in total and per role. */
export function memoryOf(snapshot: TreeSnapshot): MemorySnapshot {
  let total: MemorySnapshot = { processes: 0, byRole: {} };
  for (const { role, memory } of snapshot.processes) {
    const { processes = 0, ...figures } = total.byRole[role] ?? {};
    const ofRole = { ...combineFigures(figures, memory, sum), processes: processes + 1 };
    total = {
      ...combineFigures(total, memory, sum),
      processes: total.processes + 1,
      byRole: { ...total.byRole, [role]: ofRole },
    };
  }
  return total;
}

const PLUGIN_ROLES: ReadonlySet<string> = new Set(["plugin-host", "plugin-sandbox", "plugin-compiler"]);

const withoutPlugins = (snapshot: TreeSnapshot): TreeSnapshot => ({
  ...snapshot,
  processes: snapshot.processes.filter(({ role }) => !PLUGIN_ROLES.has(role)),
});

/** The largest total and, per role, the largest values seen in any snapshot. */
function peakOf(snapshots: readonly MemorySnapshot[]): MemorySnapshot {
  let peak: MemorySnapshot = { processes: 0, byRole: {} };
  for (const snapshot of snapshots) {
    const byRole = { ...peak.byRole };
    for (const [name, role] of Object.entries(snapshot.byRole)) {
      const { processes = 0, ...figures } = byRole[name] ?? {};
      byRole[name] = {
        ...combineFigures(figures, role, Math.max),
        processes: Math.max(processes, role.processes),
      };
    }
    peak = {
      ...combineFigures(peak, snapshot, Math.max),
      processes: Math.max(peak.processes, snapshot.processes),
      byRole,
    };
  }
  return peak;
}

/**
 * Samples the core's process tree while one scenario runs (every `intervalMs`): memory idle before,
 * peak during and one second after, and CPU time of the whole tree, of the main process and per role.
 */
export class ResourceMonitor {
  readonly #tree: ProcessTree;
  #intervalMs: number;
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

  /** From now on one sample follows the other, so that a process that lives for milliseconds is met too. */
  sampleWithoutPause(): void {
    this.#intervalMs = 1;
  }

  /** Whether a sample since the start holds a process of this role. */
  saw(role: string): boolean {
    return this.#snapshots.some(({ processes }) => processes.some((process) => process.role === role));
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
      peakWithoutPlugins: peakOf(this.#snapshots.map(withoutPlugins).map(memoryOf)),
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
      totalMs: ended.totalCpuMs - first.totalCpuMs,
      serverMs: server(ended) - server(first),
      byRoleMs,
    };
  }
}
