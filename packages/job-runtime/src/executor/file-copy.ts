import type { CancellationSignal } from "@fdash-app/application";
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
import type { PlacedTarget } from "./folder-views.ts";
import { GROUP_BYTES } from "./step-window.ts";

/** Streams `entry` into `partial`, then renames it to `target`; on failure the partial is removed. */
export async function copyFile(
  state: ExecutionState,
  entry: Entry,
  partial: VfsPath,
  target: PlacedTarget,
): Promise<Result<void, DomainError>> {
  const source = state.provider(entry.path);
  if (!source.ok) return source;
  const destination = state.provider(target.to);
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
  return putInPlace(state, entry.path, partial, target);
}

/**
 * Renames the finished temporary file to its target, unless that is the source itself. On a failure
 * it is removed, and what is at the target stays as it was.
 */
export async function putInPlace(
  state: ExecutionState,
  source: VfsPath,
  partial: VfsPath,
  target: PlacedTarget,
): Promise<Result<void, DomainError>> {
  const provider = state.provider(target.to);
  if (!provider.ok) return provider;
  const other = await state.views.refuseOntoItself(source, target, partial);
  const placed = other.ok
    ? await provider.value.rename(partial, target.to, { overwrite: target.overwrite })
    : other;
  if (!placed.ok) await provider.value.remove(partial, { recursive: false });
  return placed;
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

/** For work a cancelled job still ends. */
const NEVER: CancellationSignal = {
  aborted: false,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

/**
 * The copy has the same size, and the same checksum when configured. A cancelled job still checks
 * the files of a group, a few megabytes, so that none stays in both places; only a large file is
 * left as it is, because the user would wait for its checksum.
 */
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
  const signal = (entry.size ?? 0) <= GROUP_BYTES ? NEVER : state.input.signal;
  const hashes: string[] = [];
  for (const path of [entry.path, copy.path]) {
    const provider = state.provider(path);
    if (!provider.ok) return provider;
    const data = await provider.value.read(path);
    if (!data.ok) return data;
    const hash = await sha256(data.value, signal);
    if (!hash.ok) return hash;
    hashes.push(hash.value);
  }
  return hashes[0] === hashes[1] ? ok() : mismatch;
}
