import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";

/**
 * Loaded into a worker process with `--import <this file>?disk=<kind>&dir=<folder>`: synchronous calls
 * on paths below the folder behave like on another disk. Asynchronous calls stay as they are,
 * except for `asleep`.
 * `apart=<folder>`, a root of the test, says it is on another device, so nothing is renamed there.
 * `stopAt=<name>&stopped=<file>` holds the worker before the rename from or to a file of that name
 * (`stopAfter`: after it), so a test can end it at a known step: it writes its pid to the file and goes
 * on when that is gone. A worker that starts while the file is there is never held.
 * `stopAtCall=<n>` holds it before its nth call on a path below `dir` or a write to a file there. Never a
 * cleanup worker: one that starts late would take the hold meant for the job, which waits for it.
 *
 * - `forbidden`: they throw, so a job that succeeds made none;
 * - `slow`: each takes 3 ms;
 * - `asleep`: the first call of the kind `needs` (`metadata`, `read` or `write`), synchronous or not,
 *   takes `wake` milliseconds, and so does everything else of that kind meanwhile;
 * - `hung`: one on a path with `hang` in it never returns while the file
 *   named by `hung` exists.
 */
const parameters = new URL(import.meta.url).searchParams;
const disk = parameters.get("disk");
const dir = parameters.get("dir") ?? "";
const hung = parameters.get("hung") ?? "";
const { existsSync } = fs;
const sleeper = new Int32Array(new SharedArrayBuffer(4));

function meet(path: unknown): void {
  const text = String(path);
  if (!text.startsWith(dir)) return;
  if (disk === "forbidden") throw new Error(`A synchronous call on ${text}`);
  if (disk === "slow") Atomics.wait(sleeper, 0, 0, 3);
  if (disk === "hung" && text.includes("hang") && existsSync(hung)) Atomics.wait(sleeper, 0, 0);
}

// A busy test machine must not look like a slow disk, whose calls would be asynchronous and not hang.
if (disk === "hung") performance.now = () => 0;

type Call = (path: unknown, ...rest: unknown[]) => unknown;
const calls = fs as unknown as Record<string, Call>;
for (const name of ["lstatSync", "openSync", "readdirSync", "renameSync", "rmdirSync", "unlinkSync"]) {
  const real = calls[name];
  if (real === undefined) throw new Error(`No call ${name}`);
  calls[name] = (path, ...rest) => {
    meet(path);
    return real(path, ...rest);
  };
}
if (disk === "asleep") {
  const wakeMs = Number(parameters.get("wake"));
  let awake = false;
  let waking: Promise<void> | undefined;
  const wakeNow = () => {
    if (!awake) Atomics.wait(sleeper, 0, 0, wakeMs);
    awake = true;
  };
  const wake = () => {
    if (awake) return Promise.resolve();
    waking ??= new Promise<void>((resolve) => setTimeout(resolve, wakeMs)).then(() => {
      awake = true;
    });
    return waking;
  };
  const isBelow = (path: unknown) => String(path).startsWith(dir);
  const needs = parameters.get("needs");
  if (needs === "read") {
    // Reads name no path, and Node loads its modules through them too.
    const { openSync, read, readSync } = fs;
    const { open } = fs.promises;
    const cold = new Set<number>();
    const later = (fd: number, ...rest: [NodeJS.ArrayBufferView, number, number, number]) =>
      (cold.has(fd) ? wake() : Promise.resolve()).then(() => promisify(read)(fd, ...rest));
    Object.assign(fs, {
      openSync: (...args: Parameters<typeof openSync>) => {
        const fd = openSync(...args);
        if (isBelow(args[0])) cold.add(fd);
        return fd;
      },
      readSync: (...args: Parameters<typeof readSync>) => {
        if (cold.has(args[0])) wakeNow();
        return readSync(...args);
      },
      // Node's own form stays: the worker's link reads with it.
      read: Object.assign((...args: Parameters<typeof read>) => read(...args), { [promisify.custom]: later }),
    });
    Object.assign(fs.promises, {
      open: async (...args: Parameters<typeof open>) => {
        const handle = await open(...args);
        if (!isBelow(args[0])) return handle;
        const readHandle = handle.read.bind(handle) as (...rest: unknown[]) => Promise<unknown>;
        return Object.assign(handle, {
          read: (...rest: unknown[]) => wake().then(() => readHandle(...rest)),
        });
      },
    });
  } else {
    const names =
      needs === "metadata"
        ? ["lstat", "stat", "realpath", "readdir"]
        : ["mkdir", "rename", "rmdir", "unlink"];
    const promises = fs.promises as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    for (const name of names) {
      const now = calls[`${name}Sync`];
      const later = promises[name];
      if (now === undefined || later === undefined) throw new Error(`No call ${name}`);
      const native = (now as unknown as { native?: Call }).native;
      const waking =
        (call: Call): Call =>
        (path, ...rest) => {
          if (isBelow(path)) wakeNow();
          return call(path, ...rest);
        };
      calls[`${name}Sync`] = Object.assign(waking(now), native && { native: waking(native) });
      promises[name] = async (path, ...rest) => {
        if (isBelow(path)) await wake();
        return later(path, ...rest);
      };
    }
  }
}
const apart = parameters.get("apart");
if (apart !== null) {
  const other = <T extends { dev: number }>(path: unknown, stats: T): T => {
    if (String(path) === apart) stats.dev += 1;
    return stats;
  };
  const { statSync } = fs;
  const { stat } = fs.promises;
  Object.assign(fs, { statSync: (path: string) => other(path, statSync(path)) });
  Object.assign(fs.promises, { stat: async (path: string) => other(path, await stat(path)) });
}
const stopAt = parameters.get("stopAt") ?? parameters.get("stopAfter");
const stopped = parameters.get("stopped") ?? "";
if (stopAt !== null && !existsSync(stopped)) {
  const after = parameters.has("stopAfter");
  const { renameSync, writeFileSync } = fs;
  const { rename } = fs.promises;
  let held = false;
  const begin = (paths: readonly unknown[]): boolean => {
    if (held || !paths.some((path) => /[^\\/]*$/.exec(String(path))?.[0] === stopAt)) return false;
    held = true;
    writeFileSync(stopped, String(process.pid));
    return true;
  };
  const hold = (...paths: unknown[]) => {
    if (begin(paths)) while (existsSync(stopped)) Atomics.wait(sleeper, 0, 0, 10);
  };
  const holdLater = async (...paths: unknown[]) => {
    if (begin(paths)) while (existsSync(stopped)) await new Promise((resolve) => setTimeout(resolve, 10));
  };
  Object.assign(fs, {
    renameSync: (from: fs.PathLike, to: fs.PathLike) => {
      if (!after) hold(from, to);
      renameSync(from, to);
      if (after) hold(from, to);
    },
  });
  Object.assign(fs.promises, {
    rename: async (from: fs.PathLike, to: fs.PathLike) => {
      if (!after) await holdLater(from, to);
      await rename(from, to);
      if (after) await holdLater(from, to);
    },
  });
}
const stopAtCall = Number(parameters.get("stopAtCall"));
const isCleanup = process.argv.some((argument) => argument.startsWith("--fdash-job=cleanup"));
if (stopAtCall > 0 && !isCleanup && !existsSync(stopped)) {
  const { writeFileSync } = fs;
  let seen = 0;
  const begin = (): boolean => {
    seen += 1;
    if (seen === stopAtCall) writeFileSync(stopped, String(process.pid));
    return seen >= stopAtCall && existsSync(stopped);
  };
  const isBelow = (path: unknown) => String(path).startsWith(dir);
  const later =
    (call: Call): Call =>
    async (...args) => {
      if (begin()) while (existsSync(stopped)) await new Promise((resolve) => setTimeout(resolve, 10));
      return call(...args);
    };
  const promises = fs.promises as unknown as Record<string, Call>;
  for (const name of ["lstat", "mkdir", "open", "readdir", "rename", "rmdir", "stat", "unlink"]) {
    const now = calls[`${name}Sync`];
    const real = promises[name];
    if (now === undefined || real === undefined) throw new Error(`No call ${name}`);
    const waiting = later(real);
    calls[`${name}Sync`] = (...args) => {
      if (isBelow(args[0]) && begin()) while (existsSync(stopped)) Atomics.wait(sleeper, 0, 0, 10);
      return now(...args);
    };
    promises[name] = async (...args) => {
      if (!isBelow(args[0])) return real(...args);
      const answer = await waiting(...args);
      if (name !== "open") return answer;
      const handle = answer as fs.promises.FileHandle;
      return Object.assign(handle, { write: later(handle.write.bind(handle) as Call) });
    };
  }
}
syncBuiltinESMExports();
