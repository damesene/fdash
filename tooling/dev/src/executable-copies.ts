import { copyFile, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

/**
 * The server runs from a copy: Windows does not let cargo replace an executable that runs, and a job must be
 * run by the build of its server, not by the one that has just been made.
 */
export class ExecutableCopies {
  readonly #folder: string;
  #count = 0;
  #latest: string | undefined;

  constructor(folder: string) {
    this.#folder = folder;
  }

  get latest(): string {
    if (this.#latest === undefined) throw new Error("Nothing was built yet");
    return this.#latest;
  }

  async take(executable: string): Promise<void> {
    await mkdir(this.#folder, { recursive: true });
    await this.#removeUnused();
    this.#count += 1;
    const extension = process.platform === "win32" ? ".exe" : "";
    const copy = join(this.#folder, `fdash-server-${process.pid}-${this.#count}${extension}`);
    await copyFile(executable, copy);
    this.#latest = copy;
  }

  /** Those of sessions that have ended, and of this one all but the running one. */
  async #removeUnused(): Promise<void> {
    for (const name of await readdir(this.#folder)) {
      const session = Number(/^fdash-server-(\d+)-/.exec(name)?.[1]);
      const file = join(this.#folder, name);
      if (Number.isNaN(session) || file === this.#latest) continue;
      if (session !== process.pid && isRunning(session)) continue;
      // Windows keeps one that still runs a job; the next build removes it.
      await rm(file, { force: true }).catch(() => undefined);
    }
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
