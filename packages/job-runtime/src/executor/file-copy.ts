import {
  type DomainError,
  domainError,
  type Entry,
  err,
  isSameItem,
  isUnchanged,
  itemMark,
  ok,
  type Result,
  type VfsPath,
} from "@fdash-app/domain";
import { counted } from "./byte-sources.ts";
import type { ExecutionState } from "./execution-state.ts";
import type { PlacedTarget } from "./folder-views.ts";
import { sameContents } from "./same-contents.ts";
import type { AmendIntent } from "./step-window.ts";
import { makeTemporary } from "./temporary-file.ts";

/**
 * Streams `entry` into `partial`, then renames it to `target`; on failure the partial is removed. The
 * copy gets the time and mode of the file as it was opened, which may have changed since `entry`.
 */
export async function copyFile(
  state: ExecutionState,
  entry: Entry,
  partial: VfsPath,
  target: PlacedTarget,
  amend: AmendIntent,
): Promise<Result<void, DomainError>> {
  const source = state.provider(entry.path);
  if (!source.ok) return source;
  const destination = state.provider(target.to);
  if (!destination.ok) return destination;
  const data = await source.value.read(entry.path, undefined, { now: true });
  if (!data.ok) return data;
  const file = { ...entry, ...data.value.opened };
  if (!isUnchanged(itemMark(entry), file)) {
    const amended = await amend(file);
    if (!amended.ok) return amended;
  }
  const written = await makeTemporary(destination.value, partial, () =>
    destination.value.write(
      partial,
      counted(data.value, state.input.signal, (bytes) => state.progress.addBytes(bytes)),
      {
        overwrite: false,
        signal: state.input.signal,
        mtimeMs: file.mtimeMs,
        ...(file.mode === undefined ? {} : { mode: file.mode }),
      },
    ),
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

/** Two items as they were when their contents were found to be the same. */
export interface ComparedItems {
  readonly source: Entry;
  readonly copy: Entry;
}

/**
 * Removes the source of a move that copied, as the last step. It is kept when it is the copy itself
 * (two mounts lead to one item, `CYCLE`), when it changed since the copy began, or when the copy
 * differs. `compared`: for a copy made by an earlier attempt, both items as they were when their
 * contents were found to be the same.
 */
export async function removeCopiedSource(
  state: ExecutionState,
  entry: Entry,
  target: VfsPath,
  compared?: ComparedItems,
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
  const verified = await verifyCopy(state, source.value, copy.value, compared);
  if (!verified.ok) return verified;
  const provider = state.provider(entry.path);
  return provider.ok ? provider.value.remove(entry.path, { recursive: false }) : provider;
}

/**
 * The copy has the same size, and the same checksum when configured. One made by an earlier attempt
 * must hold the same whatever the setting: it was `compared` before, and is again when one of the
 * two changed or was replaced since.
 */
async function verifyCopy(
  state: ExecutionState,
  source: Entry,
  copy: Entry,
  compared: ComparedItems | undefined,
): Promise<Result<void, DomainError>> {
  if (compared === undefined) {
    if (source.kind !== "file") return ok();
    if (source.size === copy.size && !state.input.verifyChecksum) return ok();
  } else if (isSameItem(compared.source, source) && isSameItem(compared.copy, copy)) return ok();
  const same = await sameContents(state, source, copy);
  if (!same.ok) return same;
  if (same.value.unreadable !== undefined) return err(same.value.unreadable);
  return same.value.same
    ? ok()
    : err(
        domainError("IO_ERROR", "The copy differs from the source; the source was kept", {
          path: copy.path.toString(),
          reason: "verifyFailed",
        }),
      );
}
