import { appendFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

export interface RotatingLogFileOptions {
  /** The log folder (`app.getPath("logs")`); created on the first write. */
  readonly dir: string;
  /** The file's base name: `<name>.log`, older files `<name>.1.log` (newest) to `<name>.<keep>.log`. */
  readonly name: string;
  /** The current file is rotated once a write would take it past this size. */
  readonly maxBytes: number;
  /** How many rotated files are kept. */
  readonly keep: number;
}

/**
 * An append-only log file that rotates by size, for the desktop app's logs (the core's output and
 * the main process's own entries). Writes are queued and never block the caller; a failed write is
 * reported once on stderr and dropped, so logging can never stop the app. `flush` resolves once
 * every queued line is on disk (before a failure dialog names the file).
 */
export class RotatingLogFile {
  readonly path: string;
  readonly dir: string;
  readonly #options: RotatingLogFileOptions;
  #queue: Promise<void> = Promise.resolve();
  #size: number | undefined;
  #reportedFailure = false;

  constructor(options: RotatingLogFileOptions) {
    this.#options = options;
    this.dir = options.dir;
    this.path = this.#file(0);
  }

  /** Appends one line (a newline is added). */
  write(line: string): void {
    const text = `${line}\n`;
    this.#queue = this.#queue.then(() => this.#append(text)).catch((error: unknown) => this.#failed(error));
  }

  flush(): Promise<void> {
    return this.#queue;
  }

  async #append(text: string): Promise<void> {
    const bytes = Buffer.byteLength(text);
    if (this.#size === undefined) {
      await mkdir(this.dir, { recursive: true });
      this.#size = await sizeOf(this.path);
    }
    if (this.#size > 0 && this.#size + bytes > this.#options.maxBytes) {
      await this.#rotate();
      this.#size = 0;
    }
    await appendFile(this.path, text, "utf8");
    this.#size += bytes;
  }

  /** `<name>.log` becomes `<name>.1.log`, `.1` becomes `.2`, and so on; the oldest is deleted. */
  async #rotate(): Promise<void> {
    await rm(this.#file(this.#options.keep), { force: true });
    for (let index = this.#options.keep - 1; index >= 0; index -= 1) {
      try {
        await rename(this.#file(index), this.#file(index + 1));
      } catch (error) {
        if ((error as { code?: unknown }).code !== "ENOENT") throw error;
      }
    }
  }

  #file(index: number): string {
    return join(this.dir, index === 0 ? `${this.#options.name}.log` : `${this.#options.name}.${index}.log`);
  }

  #failed(error: unknown): void {
    // The size is read again on the next write: a rotation may have stopped half-way.
    this.#size = undefined;
    if (this.#reportedFailure) return;
    this.#reportedFailure = true;
    process.stderr.write(`fdash: cannot write the log file ${this.path}: ${String(error)}\n`);
  }
}

async function sizeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return 0;
    throw error;
  }
}
