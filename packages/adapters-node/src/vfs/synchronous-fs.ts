import {
  type BigIntStats,
  close,
  closeSync,
  constants,
  fchmod,
  fchmodSync,
  fstat,
  fstatSync,
  fsync,
  futimes,
  futimesSync,
  lstatSync,
  mkdirSync,
  openSync,
  read,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
  renameSync,
  rmdirSync,
  type Stats,
  type StatsFs,
  statfsSync,
  statSync,
  symlinkSync,
  unlinkSync,
  write,
  writeSync,
} from "node:fs";
import { promisify } from "node:util";
import { AwakeDisk, type DiskUse, type Place, placeOf } from "./awake-disk.ts";
import { EventLoopTurns } from "./event-loop-turns.ts";
import { utimesTime } from "./file-time.ts";
import { ASYNC_FS, type FsCalls, type OpenFile, SMALL_FILE_BYTES } from "./fs-calls.ts";
import { SlowCalls } from "./slow-calls.ts";

/**
 * The only place that calls the filesystem synchronously, and only for the job worker (ADR-0039): a
 * process of its own whose event loop serves one job. A small file costs dozens of calls, and handing
 * each to a thread takes many times longer than the call itself.
 *
 * - Before a call, timers and messages get their turn when the calls before it took 10 ms
 *   (`EventLoopTurns`), so heartbeats, progress and a cancel go on.
 * - Only the first 256 KiB of a file are read or written this way. The data of larger files and every
 *   request to write it to the disk stay asynchronous.
 * - A root whose calls turn out to be slow is called asynchronously from then on (`SlowCalls`).
 * - A call that may have to wake the disk goes to a thread, because that takes longer than the
 *   supervisor waits (`AwakeDisk`): the first of its kind, also after a pause.
 * - A call that never returns stops the heartbeat, and the supervisor kills the worker (brief 7.4).
 */
class SynchronousFs implements FsCalls {
  readonly #turns: EventLoopTurns;
  readonly #now: () => number;
  readonly #onSlow: () => void;
  readonly #calls = new SlowCalls();
  readonly #disk: AwakeDisk;

  constructor(options: {
    readonly turns: EventLoopTurns;
    readonly now: () => number;
    readonly onSlow: () => void;
  }) {
    this.#turns = options.turns;
    this.#now = options.now;
    this.#onSlow = options.onSlow;
    this.#disk = new AwakeDisk(options.now);
  }

  lstat(path: Buffer): Promise<BigIntStats> {
    return this.run(
      placeOf("metadata", path),
      () => lstatSync(path, { bigint: true }),
      () => ASYNC_FS.lstat(path),
    );
  }

  stat(path: string): Promise<Stats> {
    return this.run(
      placeOf("metadata", path),
      () => statSync(path),
      () => ASYNC_FS.stat(path),
    );
  }

  statfs(path: Buffer): Promise<StatsFs> {
    return this.run(
      placeOf("metadata", path),
      () => statfsSync(path),
      () => ASYNC_FS.statfs(path),
    );
  }

  realpath(path: string | Buffer): Promise<Buffer> {
    return this.run(
      placeOf("metadata", path),
      () => realpathSync.native(path, { encoding: "buffer" }),
      () => ASYNC_FS.realpath(path),
    );
  }

  readdir(path: Buffer): Promise<Buffer[]> {
    return this.run(
      placeOf("listing", path),
      () => readdirSync(path, { encoding: "buffer" }),
      () => ASYNC_FS.readdir(path),
    );
  }

  readlink(path: Buffer): Promise<Buffer> {
    return this.run(
      placeOf("metadata", path),
      () => readlinkSync(path, { encoding: "buffer" }),
      () => ASYNC_FS.readlink(path),
    );
  }

  open(path: Buffer, flags: string | number, mode?: number): Promise<OpenFile> {
    return this.run<OpenFile>(
      placeOf(isForWriting(flags) ? "create" : "metadata", path),
      () => new SynchronousFile(this, path, openSync(path, flags, mode)),
      () => ASYNC_FS.open(path, flags, mode),
    );
  }

  async mkdir(path: Buffer): Promise<void> {
    await this.run(
      placeOf("create", path),
      () => mkdirSync(path),
      () => ASYNC_FS.mkdir(path),
    );
    this.#disk.made(path);
  }

  rmdir(path: Buffer): Promise<void> {
    return this.run(
      placeOf("change", path),
      () => rmdirSync(path),
      () => ASYNC_FS.rmdir(path),
    );
  }

  rename(from: Buffer, to: Buffer): Promise<void> {
    return this.run(
      placeOf("change", to),
      () => renameSync(from, to),
      () => ASYNC_FS.rename(from, to),
    );
  }

  unlink(path: Buffer): Promise<void> {
    return this.run(
      placeOf("change", path),
      () => unlinkSync(path),
      () => ASYNC_FS.unlink(path),
    );
  }

  symlink(target: Buffer, path: Buffer): Promise<void> {
    return this.run(
      placeOf("create", path),
      () => symlinkSync(target, path),
      () => ASYNC_FS.symlink(target, path),
    );
  }

  /** Makes a call now, or on a thread when the root is slow or its disk may be asleep. */
  async run<T>(place: Place, now: () => T, onThread: () => Promise<T>): Promise<T> {
    if (!this.#calls.slow && this.#turns.due()) await this.#turns.pass();
    // Together with it they would keep each other on threads, and the disk is asleep for them too.
    while (!this.#calls.slow && this.#disk.waking !== undefined) await this.#disk.waking;
    if (this.#calls.slow) return onThread();
    if (!this.#disk.answers(place)) return this.#disk.wake(place, onThread);
    const started = this.#now();
    try {
      return now();
    } finally {
      this.#disk.answered(place);
      if (this.#calls.took(this.#now() - started)) this.#onSlow();
    }
  }
}

function isForWriting(flags: string | number): boolean {
  if (typeof flags === "string") return flags !== "r";
  return (flags & (constants.O_WRONLY | constants.O_RDWR)) !== 0;
}

const onThread = {
  stat: promisify(fstat) as (fd: number, options: { bigint: true }) => Promise<BigIntStats>,
  read: promisify(read),
  write: promisify(write),
  chmod: promisify(fchmod),
  utimes: promisify(futimes),
  sync: promisify(fsync),
  close: promisify(close),
};

/** A file opened synchronously. It works on when its root turns out to be slow. */
class SynchronousFile implements OpenFile {
  readonly #fs: SynchronousFs;
  readonly #path: Buffer;
  readonly #fd: number;
  /** Bytes asked for or written so far. */
  #bytes = 0;

  constructor(fs: SynchronousFs, path: Buffer, fd: number) {
    this.#fs = fs;
    this.#path = path;
    this.#fd = fd;
  }

  stat(): Promise<BigIntStats> {
    return this.#fs.run(
      this.#at("metadata"),
      () => fstatSync(this.#fd, { bigint: true }),
      () => onThread.stat(this.#fd, { bigint: true }),
    );
  }

  read(buffer: Uint8Array, offset: number, length: number, position: number) {
    const later = () => onThread.read(this.#fd, buffer, offset, length, position);
    return this.#moves(length)
      ? this.#fs.run(
          this.#at("read"),
          () => ({ bytesRead: readSync(this.#fd, buffer, offset, length, position) }),
          later,
        )
      : later();
  }

  write(buffer: Uint8Array, offset: number, length: number) {
    const later = () => onThread.write(this.#fd, buffer, offset, length);
    return this.#moves(length)
      ? this.#fs.run(
          this.#at("write"),
          () => ({ bytesWritten: writeSync(this.#fd, buffer, offset, length) }),
          later,
        )
      : later();
  }

  chmod(mode: number): Promise<void> {
    return this.#fs.run(
      this.#at("write"),
      () => fchmodSync(this.#fd, mode),
      () => onThread.chmod(this.#fd, mode),
    );
  }

  utimes(atimeMs: number, mtimeMs: number): Promise<void> {
    const atime = utimesTime(atimeMs);
    const mtime = utimesTime(mtimeMs);
    return this.#fs.run(
      this.#at("write"),
      () => futimesSync(this.#fd, atime, mtime),
      () => onThread.utimes(this.#fd, atime, mtime),
    );
  }

  /** Waits for the disk itself, and a group of files is written faster when all are asked at once. */
  sync(): Promise<void> {
    return onThread.sync(this.#fd);
  }

  close(): Promise<void> {
    // A network folder may send what was written only now.
    return this.#bytes <= SMALL_FILE_BYTES
      ? this.#fs.run(
          this.#at("metadata"),
          () => closeSync(this.#fd),
          () => onThread.close(this.#fd),
        )
      : onThread.close(this.#fd);
  }

  #at(use: DiskUse): Place {
    return placeOf(use, this.#path);
  }

  /** Counts `length` more bytes; whether they still belong to a small file. */
  #moves(length: number): boolean {
    this.#bytes += length;
    return this.#bytes <= SMALL_FILE_BYTES;
  }
}

/**
 * Makes the calls of each root of this worker, for `LocalRootRegistry`. `onSlow` is told once for a
 * root that is called asynchronously from now on.
 */
export function synchronousFsFor(
  onSlow: (rootId: string) => void,
  now: () => number = () => performance.now(),
): (rootId: string) => FsCalls {
  const turns = new EventLoopTurns(now);
  return (rootId) => new SynchronousFs({ turns, now, onSlow: () => onSlow(rootId) });
}
