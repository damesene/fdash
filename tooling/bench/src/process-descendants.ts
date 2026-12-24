/** A running process as the system lists it. */
export interface ListedProcess {
  readonly pid: number;
  readonly parent: number;
  /**
   * When it was created, in the unit of the system's list; undefined when the system does not say. A `bigint`,
   * because the numbers of Windows are too large for a `number` to keep their order.
   */
  readonly created: bigint | undefined;
}

/** The idle process and `System`: no program starts below them, and `System` seems to be the parent of others. */
const SYSTEM_PIDS: ReadonlySet<number> = new Set([0, 4]);

/** Processes of Windows from lines of `<pid> <parent> <creation time>`; the last may be missing. */
export function windowsProcesses(list: string): ListedProcess[] {
  return list.split(/\r?\n/).flatMap((line) => {
    const [, pid, parent, created] = /^(\d+) (\d+) (\d*)$/.exec(line.trimStart()) ?? [];
    if (pid === undefined || SYSTEM_PIDS.has(Number(pid))) return [];
    return { pid: Number(pid), parent: Number(parent), created: created ? BigInt(created) : undefined };
  });
}

/** A process of Linux from its `/proc/<pid>/stat`; undefined for one that has ended and waits for its parent. */
export function linuxProcess(pid: number, stat: string): ListedProcess | undefined {
  // The program's name stands in brackets and may hold any character.
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const [state, parent] = fields;
  const started = fields[19];
  if (state === "Z") return undefined;
  return { pid, parent: Number(parent), created: started ? BigInt(started) : undefined };
}

/**
 * The process `root` and everything it has started, directly or not, that still runs.
 *
 * A process keeps the id of its parent after that has ended, and Windows soon gives the id to another process,
 * which would then seem to have started it. So a child counts only when it was created no earlier than its
 * parent. Equal times count: both systems round them, and a program often starts another at once. When a time
 * is not known, nothing shows that one started the other, so it does not count.
 */
export function withDescendants(all: readonly ListedProcess[], root: number): number[] {
  const tree = all.filter(({ pid }) => pid === root).slice(0, 1);
  const found = new Set(tree.map(({ pid }) => pid));
  // Grows while it is walked: the children of children follow.
  for (const { pid, created } of tree) {
    if (created === undefined) continue;
    for (const child of all) {
      if (child.parent !== pid || found.has(child.pid)) continue;
      if (child.created === undefined || child.created < created) continue;
      found.add(child.pid);
      tree.push(child);
    }
  }
  return [...found];
}
