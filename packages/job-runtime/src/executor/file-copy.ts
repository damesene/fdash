import {
  type DomainError,
  domainError,
  type Entry,
  err,
  isUnchanged,
  itemMark,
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

/**
 * Removes the source of a move that copied, as the last step. It is kept when it is the copy itself
 * (two mounts lead to one item, `CYCLE`), when it changed since the copy began, or when the copy
 * differs.
 */
export async function removeCopiedSource(
  state: ExecutionState,
  entry: Entry,
  target: VfsPath,
): Promise<Result<void, DomainError>> {
  const source = await state.stat(entry.path);
  if (!source.ok) return source;
  const copy = await state.stat(target);
  if (!copy.ok) return copy;
  if (source.value.identity !== undefined && source.value.identity === copy.value.identity) {
    return err(
      domainError("CYCLE", "The item cannot be moved onto itself", {
        from: entry.path.toString(),
        to: target.toString(),
      }),
    );
  }
  if (!isUnchanged(itemMark(entry), source.value)) {
    return err(
      domainError("IO_ERROR", "The source changed while it was moved; it was kept", {
        path: entry.path.toString(),
        reason: "sourceChanged",
      }),
    );
  }
  if (entry.kind === "file") {
    const verified = await verifyCopy(state, entry, copy.value);
    if (!verified.ok) return verified;
  }
  const provider = state.provider(entry.path);
  return provider.ok ? provider.value.remove(entry.path, { recursive: false }) : provider;
}

/** The copy has the same size, and the same checksum when configured. */
async function verifyCopy(
  state: ExecutionState,
  entry: Entry,
  copy: Entry,
): Promise<Result<void, DomainError>> {
  const mismatch = err(
    domainError("IO_ERROR", "The copy differs from the source; the source was kept", {
      path: copy.path.toString(),
      reason: "verifyFailed",
    }),
  );
  if (copy.size !== entry.size) return mismatch;
  if (!state.input.verifyChecksum) return ok();
  const hashes: string[] = [];
  for (const path of [entry.path, copy.path]) {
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
