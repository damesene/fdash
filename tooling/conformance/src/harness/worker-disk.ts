import { existsSync } from "node:fs";
import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { killAndWait } from "./processes.ts";
import { currentTarget, FAULT_EXECUTABLE, NODE_WORKER, REPOSITORY } from "./target.ts";
import { until } from "./until.ts";

/** The parameters of `apps/worker/src/test-support/disk-fixture.ts`, which describes them. */
type DiskFaults = Readonly<Record<string, string>>;

/** Where a job stops: before or after the rename of a file, or at its nth file call. */
export type StopPoint =
  { readonly stopAt: string } | { readonly stopAfter: string } | { readonly stopAtCall: string };

/**
 * The disk of the job workers of a core. A server hands its workers no variables of a test, so they run
 * from a folder of the test, where each finds at its start what its disk does (the file `disk`).
 */
export interface WorkerDisk {
  /** What the disk does for the workers that start from now on; nothing without faults. */
  setFaults(faults?: DiskFaults): Promise<void>;
  /**
   * Holds the next worker at `point`; at an nth file call only the worker of a job, never a cleanup. The
   * workers after it are not held, until this is called again.
   */
  holdAt(point: StopPoint, faults?: DiskFaults): Promise<void>;
  /** The process id of the worker once it is held. */
  untilHeld(): Promise<number>;
  /** Kills the held worker and waits until it is gone. */
  killHeld(): Promise<void>;
}

/** Makes the folder of the workers and answers what the server must run for a job. */
export async function makeWorkerDisk(
  folder: string,
): Promise<{ readonly entry: string; readonly disk: WorkerDisk }> {
  await mkdir(folder);
  const faultsFile = join(folder, "disk");
  const held = join(folder, "held");
  const setFaults = async (faults?: DiskFaults) => {
    if (faults === undefined) await rm(faultsFile, { force: true });
    else await writeFile(faultsFile, new URLSearchParams(faults).toString());
  };
  // Empty for a moment while the worker writes it.
  const pidOfHeld = async () => (existsSync(held) ? Number(await readFile(held, "utf8")) : 0);
  const untilHeld = () => until(pidOfHeld, (pid) => pid > 0, { interval: 10 });
  return {
    entry: await makeEntry(folder),
    disk: {
      setFaults,
      holdAt: async (point, faults = {}) => {
        await rm(held, { force: true });
        await setFaults({ ...faults, ...point, stopped: held });
      },
      untilHeld,
      killHeld: async () => {
        await killAndWait(await untilHeld());
      },
    },
  };
}

/** The Node worker behind the fixture, or a link to the Rust executable that has the faults built in. */
async function makeEntry(folder: string): Promise<string> {
  if (currentTarget().worker === "rust") {
    const entry = join(folder, process.platform === "win32" ? "fdash-worker.exe" : "fdash-worker");
    await link(FAULT_EXECUTABLE, entry);
    return entry;
  }
  const entry = join(folder, "main.mjs");
  const fixture = pathToFileURL(join(REPOSITORY, "apps/worker/dist/test-support/disk-fixture.js")).href;
  await writeFile(
    entry,
    `import { existsSync, readFileSync } from "node:fs";
const disk = new URL("disk", import.meta.url);
if (existsSync(disk)) await import("${fixture}?" + readFileSync(disk, "utf8"));
await import("${pathToFileURL(NODE_WORKER).href}");
`,
  );
  return entry;
}
