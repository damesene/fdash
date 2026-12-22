import {
  type DomainError,
  domainError,
  type Entry,
  err,
  ok,
  type Result,
  type VfsPath,
} from "@fdash-app/domain";
import { counted, sha256 } from "./byte-sources.ts";
import type { ExecutionState } from "./execution-state.ts";

/** Streams `entry` into `partial`, then renames it to `target`; on failure the partial is removed. */
export async function copyFile(
  state: ExecutionState,
  entry: Entry,
  partial: VfsPath,
  target: VfsPath,
  overwrite: boolean,
): Promise<Result<void, DomainError>> {
  const source = state.provider(entry.path);
  if (!source.ok) return source;
  const destination = state.provider(target);
  if (!destination.ok) return destination;
  // A partial file of the same name may survive from a killed earlier attempt.
  await destination.value.remove(partial, { recursive: false });
  const data = await source.value.read(entry.path);
  if (!data.ok) return data;
  const written = await destination.value.write(
    partial,
    counted(data.value, state.input.signal, (bytes) => state.progress.addBytes(bytes)),
    {
      overwrite: false,
      signal: state.input.signal,
      mtimeMs: entry.mtimeMs,
      ...(entry.mode === undefined ? {} : { mode: entry.mode }),
    },
  );
  if (!written.ok) return written;
  const renamed = await destination.value.rename(partial, target, { overwrite });
  if (!renamed.ok) {
    await destination.value.remove(partial, { recursive: false });
    return renamed;
  }
  return ok();
}

/** Before a cross-device move deletes its source: same size, and same checksum when configured. */
export async function verifyCopy(
  state: ExecutionState,
  entry: Entry,
  target: VfsPath,
): Promise<Result<void, DomainError>> {
  const copy = await state.stat(target);
  if (!copy.ok) return copy;
  const mismatch = err(
    domainError("IO_ERROR", "The copy differs from the source; the source was kept", {
      path: target.toString(),
      reason: "verifyFailed",
    }),
  );
  if (copy.value.size !== entry.size) return mismatch;
  if (!state.input.verifyChecksum) return ok();
  const hashes: string[] = [];
  for (const path of [entry.path, target]) {
    const provider = state.provider(path);
    if (!provider.ok) return provider;
    const data = await provider.value.read(path);
    if (!data.ok) return data;
    const hash = await sha256(data.value, state.input.signal);
    if (!hash.ok) return hash;
    hashes.push(hash.value);
  }
  return hashes[0] === hashes[1] ? ok() : mismatch;
}
