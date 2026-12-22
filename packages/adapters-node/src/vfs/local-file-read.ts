import { constants } from "node:fs";
import { type FileHandle, lstat, open } from "node:fs/promises";
import { type ByteRange, type ByteSource, ByteSourceError } from "@fdash-app/application";
import { type DomainError, domainError, err, ok, type Result, type VfsPath } from "@fdash-app/domain";
import { fsError } from "./fs-error.ts";
import type { LocalPathResolver } from "./local-path-resolver.ts";

const READ_CHUNK = 256 * 1024;
/** Read-only; `O_NONBLOCK` so a FIFO swapped in never blocks a thread (refused as "not a file"). */
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

interface OpenedFile {
  readonly handle: FileHandle;
  readonly ino: number;
  readonly dev: number;
}

/**
 * Reads a regular file of a local root as a lazy `ByteSource` (brief 7.5). The file is opened and
 * checked now, then closed: nothing stays open until the consumer starts reading, so a source that
 * is dropped unread leaks no handle (M1-07); the reopened file must be the one checked here.
 */
export async function readLocalFile(
  resolver: LocalPathResolver,
  path: VfsPath,
  range: ByteRange | undefined,
): Promise<Result<ByteSource, DomainError>> {
  const start = range?.start ?? 0;
  const end = range?.end;
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    (end !== undefined && (!Number.isSafeInteger(end) || end < start))
  ) {
    return err(domainError("VALIDATION_ERROR", "Invalid byte range", { path: path.toString() }));
  }
  const checked = await openChecked(resolver, path);
  if (!checked.ok) return checked;
  const identity = checked.value;
  await identity.handle.close();
  return ok(
    readChunks(
      async () => {
        const reopened = await openChecked(resolver, path);
        if (!reopened.ok) throw new ByteSourceError(reopened.error);
        if (reopened.value.ino !== identity.ino || reopened.value.dev !== identity.dev) {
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
  );
}

/** Opens a regular file inside the root without blocking on FIFOs, checked after opening. */
async function openChecked(
  resolver: LocalPathResolver,
  path: VfsPath,
): Promise<Result<OpenedFile, DomainError>> {
  const real = await resolver.resolve(path);
  if (!real.ok) return real;
  let handle: FileHandle;
  try {
    handle = await open(real.value, OPEN_FLAGS);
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
    const recheck = again.ok ? await lstat(again.value) : undefined;
    if (recheck === undefined || recheck.ino !== stats.ino || recheck.dev !== stats.dev) {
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
    return ok({ handle, ino: stats.ino, dev: stats.dev });
  } catch (error) {
    await handle.close();
    return err(fsError(error, path.toString()));
  }
}

async function* readChunks(
  openFile: () => Promise<FileHandle>,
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
