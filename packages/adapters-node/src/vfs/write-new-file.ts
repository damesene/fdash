import { constants } from "node:fs";
import { type FileHandle, open, unlink } from "node:fs/promises";
import { type ByteSource, ByteSourceError, type WriteOptions } from "@fdash-app/application";
import { type DomainError, domainError, err, ok, type Result, type VfsPath } from "@fdash-app/domain";
import { createError, fsError } from "./fs-error.ts";

const CREATE_EXCLUSIVE =
  constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);

/**
 * Streams `data` into a new file at `into` (created exclusively, never through a link), then
 * applies the mode (when `applyMode`) and mtime of `options`. On a failure (also one reported by closing
 * the file) or a cancellation the partial file is removed. `path` is only used in errors, `openFile` is
 * replaced only by tests.
 */
export async function writeNewFile(
  path: VfsPath,
  into: Buffer,
  data: ByteSource,
  options: WriteOptions,
  applyMode: boolean,
  openFile: typeof open = open,
): Promise<Result<void, DomainError>> {
  let handle: FileHandle;
  try {
    handle = await openFile(into, CREATE_EXCLUSIVE, 0o666);
  } catch (error) {
    return err(createError(error, path.toString()));
  }
  let failure: DomainError | undefined;
  try {
    for await (const chunk of data) {
      if (options.signal?.aborted === true) {
        failure = domainError("CANCELLED", "Write cancelled", { path: path.toString() });
        break;
      }
      await writeAll(handle, chunk);
    }
    if (failure === undefined && applyMode && options.mode !== undefined)
      await handle.chmod(options.mode & 0o7777);
    if (failure === undefined && options.mtimeMs !== undefined) {
      const seconds = options.mtimeMs / 1000;
      await handle.utimes(Date.now() / 1000, seconds);
    }
  } catch (error) {
    failure = error instanceof ByteSourceError ? error.error : fsError(error, path.toString());
  }
  try {
    await handle.close();
  } catch (error) {
    // A network filesystem may report only here that the data did not arrive.
    failure ??= fsError(error, path.toString());
  }
  if (failure !== undefined) {
    await unlink(into).catch(() => undefined);
    return err(failure);
  }
  return ok();
}

async function writeAll(handle: FileHandle, chunk: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset);
    offset += bytesWritten;
  }
}
