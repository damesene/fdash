import type { BigIntStats, Stats, StatsFs } from "node:fs";
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  realpath,
  rename,
  rmdir,
  stat,
  statfs,
  symlink,
  unlink,
} from "node:fs/promises";
import { utimesTime } from "./file-time.ts";

/** A file up to this size is a small one: its content moves in one call. */
export const SMALL_FILE_BYTES = 256 * 1024;

/** An open file; the part of Node's `FileHandle` the local roots use. */
export interface OpenFile {
  /** With bigint numbers, like `lstat`. */
  stat(): Promise<BigIntStats>;
  read(
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ): Promise<{ readonly bytesRead: number }>;
  /** Writes at the end of what was written before. */
  write(buffer: Uint8Array, offset: number, length: number): Promise<{ readonly bytesWritten: number }>;
  chmod(mode: number): Promise<void>;
  /** Times in milliseconds. */
  utimes(atimeMs: number, mtimeMs: number): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

/**
 * The calls a local root makes to the operating system. Everything below `LocalVfsProvider` goes
 * through one of these, so how a call is made (`ASYNC_FS` here) is decided in one place. Paths and
 * names are bytes; errors are thrown as Node throws them.
 */
export interface FsCalls {
  /** With bigint numbers: identities and times do not fit a double. */
  lstat(path: Buffer): Promise<BigIntStats>;
  stat(path: string): Promise<Stats>;
  statfs(path: Buffer): Promise<StatsFs>;
  realpath(path: string | Buffer): Promise<Buffer>;
  readdir(path: Buffer): Promise<Buffer[]>;
  readlink(path: Buffer): Promise<Buffer>;
  open(path: Buffer, flags: string | number, mode?: number): Promise<OpenFile>;
  mkdir(path: Buffer): Promise<void>;
  rmdir(path: Buffer): Promise<void>;
  rename(from: Buffer, to: Buffer): Promise<void>;
  unlink(path: Buffer): Promise<void>;
  symlink(target: Buffer, path: Buffer): Promise<void>;
}

/** A `FileHandle` that answers `stat` with bigint numbers. */
class ThreadFile implements OpenFile {
  readonly #handle: FileHandle;

  constructor(handle: FileHandle) {
    this.#handle = handle;
  }

  stat() {
    return this.#handle.stat({ bigint: true });
  }

  read(buffer: Uint8Array, offset: number, length: number, position: number) {
    return this.#handle.read(buffer, offset, length, position);
  }

  write(buffer: Uint8Array, offset: number, length: number) {
    return this.#handle.write(buffer, offset, length);
  }

  chmod(mode: number) {
    return this.#handle.chmod(mode);
  }

  utimes(atimeMs: number, mtimeMs: number) {
    return this.#handle.utimes(utimesTime(atimeMs), utimesTime(mtimeMs));
  }

  sync() {
    return this.#handle.sync();
  }

  close() {
    return this.#handle.close();
  }
}

/** Every call on Node's thread pool: the event loop never waits for a disk. */
export const ASYNC_FS: FsCalls = {
  lstat: (path) => lstat(path, { bigint: true }),
  stat: (path) => stat(path),
  statfs: (path) => statfs(path),
  realpath: (path) => realpath(path, { encoding: "buffer" }),
  readdir: (path) => readdir(path, { encoding: "buffer" }),
  readlink: (path) => readlink(path, { encoding: "buffer" }),
  open: async (path, flags, mode) => new ThreadFile(await open(path, flags, mode)),
  mkdir: (path) => mkdir(path),
  rmdir: (path) => rmdir(path),
  rename: (from, to) => rename(from, to),
  unlink: (path) => unlink(path),
  symlink: (target, path) => symlink(target, path),
};
