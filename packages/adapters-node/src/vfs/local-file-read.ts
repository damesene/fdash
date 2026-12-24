import { type BigIntStats, constants } from "node:fs";
import { type ByteRange, ByteSourceError, type OpenedContent, type OpenedFile } from "@fdash-app/application";
import { type DomainError, domainError, err, ok, type Result, type VfsPath } from "@fdash-app/domain";
import { mtimeMsOf } from "./file-time.ts";
import { type FsCalls, type OpenFile, SMALL_FILE_BYTES } from "./fs-calls.ts";
import { fsError } from "./fs-error.ts";
import type { LocalPathResolver } from "./local-path-resolver.ts";

const READ_CHUNK = SMALL_FILE_BYTES;
/** Read-only; `O_NONBLOCK` so a FIFO swapped in never blocks a thread (refused as "not a file"). */
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

interface CheckedFile {
  readonly handle: OpenFile;
  readonly stats: BigIntStats;
}

export interface LocalReadOptions {
  readonly range?: ByteRange | undefined;
  /** Read a small file at once, through the handle it was checked with (`ReadOptions.now`). */
  readonly now: boolean;
  /** Whether the root has POSIX permissions. */
  readonly posix: boolean;
}

/**
 * Reads a regular file of a local root as a lazy `ByteSource` (brief 7.5). The file is opened and
 * checked now, then closed: nothing stays open until the consumer starts reading, so a source that
 * is dropped unread leaks no handle (M1-07); the reopened file must be the one checked here. With
 * `now` a file of less than one chunk is read here and never opened again; one that turns out to
 * have another size than when it was opened is being written, so it is read to its end as usual.
 */
export async function readLocalFile(
  fs: FsCalls,
  resolver: LocalPathResolver,
  path: VfsPath,
  { range, now, posix }: LocalReadOptions,
): Promise<Result<OpenedContent, DomainError>> {
  const start = range?.start ?? 0;
  const end = range?.end;
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    (end !== undefined && (!Number.isSafeInteger(end) || end < start))
  ) {
    return err(domainError("VALIDATION_ERROR", "Invalid byte range", { path: path.toString() }));
  }
  const checked = await openChecked(fs, resolver, path);
  if (!checked.ok) return checked;
  const { handle, stats: identity } = checked.value;
  let latest = identity;
  try {
    if (now && range === undefined && identity.size < BigInt(READ_CHUNK)) {
      const whole = await readWhole(handle, Number(identity.size));
      if (whole !== undefined) return ok(contentOf(single(whole), identity, posix));
      latest = await handle.stat();
    }
  } catch (error) {
    return err(fsError(error, path.toString()));
  } finally {
    await handle.close();
  }
  return ok(
    contentOf(
      readChunks(
        async () => {
          const reopened = await openChecked(fs, resolver, path);
          if (!reopened.ok) throw new ByteSourceError(reopened.error);
          if (!isSameFile(reopened.value.stats, identity)) {
            await reopened.value.handle.close();
            throw new ByteSourceError(
              domainError("IO_ERROR", "The file was replaced before it was read", {
                path: path.toString(),
                reason: "changed",
              }),
            );
          }
          return reopened.value.handle;
        },
        start,
        end,
      ),
      latest,
      posix,
    ),
  );
}

/** Compared as bigint numbers: as a floating point one, the ids of new files on Windows are often equal. */
function isSameFile(a: BigIntStats, b: BigIntStats): boolean {
  return a.ino === b.ino && a.dev === b.dev;
}

function contentOf(bytes: AsyncIterable<Uint8Array>, stats: BigIntStats, posix: boolean): OpenedContent {
  const opened: OpenedFile = {
    size: Number(stats.size),
    mtimeMs: mtimeMsOf(stats),
    ...(posix ? { mode: Number(stats.mode) & 0o7777 } : {}),
  };
  return { opened, [Symbol.asyncIterator]: () => bytes[Symbol.asyncIterator]() };
}

async function* single(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  if (bytes.byteLength > 0) yield bytes;
}

/**
 * All `size` bytes of an open file, or `undefined` when it has more or fewer by now. It asks for one
 * byte more than there should be, so a file that grew shows without another call.
 */
async function readWhole(handle: OpenFile, size: number): Promise<Uint8Array | undefined> {
  const buffer = Buffer.allocUnsafe(size + 1);
  let length = 0;
  for (;;) {
    const { bytesRead } = await handle.read(buffer, length, buffer.byteLength - length, length);
    length += bytesRead;
    if (length === size) return buffer.subarray(0, size);
    if (bytesRead === 0 || length > size) return undefined;
  }
}

/** Opens a regular file inside the root without blocking on FIFOs, checked after opening. */
async function openChecked(
  fs: FsCalls,
  resolver: LocalPathResolver,
  path: VfsPath,
): Promise<Result<CheckedFile, DomainError>> {
  const real = await resolver.resolve(path);
  if (!real.ok) return real;
  let handle: OpenFile;
  try {
    handle = await fs.open(real.value, OPEN_FLAGS);
  } catch (error) {
    return err(fsError(error, path.toString()));
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      await handle.close();
      return err(domainError("VALIDATION_ERROR", "Not a file", { path: path.toString() }));
    }
    // A link swapped in between the check and the open is refused: the path must still lead to
    // the opened file inside the root.
    const again = await resolver.resolve(path);
    const recheck = again.ok ? await fs.lstat(again.value) : undefined;
    if (recheck === undefined || !isSameFile(recheck, stats)) {
      await handle.close();
      return again.ok
        ? err(
            domainError("IO_ERROR", "The file changed while it was opened", {
              path: path.toString(),
              reason: "changed",
            }),
          )
        : again;
    }
    return ok({ handle, stats });
  } catch (error) {
    await handle.close();
    return err(fsError(error, path.toString()));
  }
}

async function* readChunks(
  openFile: () => Promise<OpenFile>,
  start: number,
  end: number | undefined,
): AsyncGenerator<Uint8Array> {
  const handle = await openFile();
  try {
    let position = start;
    for (;;) {
      const want = end === undefined ? READ_CHUNK : Math.min(READ_CHUNK, end - position);
      if (want <= 0) return;
      const buffer = Buffer.allocUnsafe(want);
      const { bytesRead } = await handle.read(buffer, 0, want, position);
      if (bytesRead === 0) {
        if (end === undefined) return;
        // Fewer bytes than announced: fail, so the transport aborts instead of leaving the client
        // waiting for bytes that never come (M1-01).
        throw new ByteSourceError(
          domainError("IO_ERROR", "The file shrank while it was read", { reason: "changed" }),
        );
      }
      position += bytesRead;
      yield buffer.subarray(0, bytesRead);
    }
  } finally {
    await handle.close();
  }
}
