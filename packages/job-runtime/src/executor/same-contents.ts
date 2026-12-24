import type { ByteSource, CancellationSignal } from "@fdash-app/application";
import type { DomainError, Entry, Result, VfsPath } from "@fdash-app/domain";
import { ok } from "@fdash-app/domain";
import { sha256, single } from "./byte-sources.ts";
import type { ExecutionState } from "./execution-state.ts";
import { GROUP_BYTES } from "./step-window.ts";

/** For work a cancelled job still ends. */
const NEVER: CancellationSignal = {
  aborted: false,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

export interface Comparison {
  readonly same: boolean;
  /** Why the copy could not be read, so nothing is known about its contents. */
  readonly unreadable?: DomainError;
}

/**
 * Whether two items hold the same: files the same bytes, by checksum, links the same target. A link
 * without a known target and any other kind of item are never the same, because nothing shows it.
 * A cancelled job still compares the files of a group, a few megabytes, so that none stays in both
 * places; only a large file is left as it is, because the user would wait for its checksum. An error
 * is one of reading `source`; a `copy` that cannot be read answers `unreadable`, which proves nothing.
 */
export async function sameContents(
  state: ExecutionState,
  source: Entry,
  copy: Entry,
): Promise<Result<Comparison, DomainError>> {
  if (source.kind !== copy.kind) return ok({ same: false });
  if (source.kind === "symlink") {
    const target = source.symlink?.target;
    return ok({ same: target !== undefined && copy.symlink?.target?.equals(target) === true });
  }
  if (source.kind !== "file" || source.size !== copy.size) return ok({ same: false });
  const signal = (source.size ?? 0) <= GROUP_BYTES ? NEVER : state.input.signal;
  const wanted = await checksumOf(state, source.path, signal);
  return wanted.ok ? compareWith(state, copy, wanted.value, signal) : wanted;
}

async function compareWith(
  state: ExecutionState,
  copy: Entry,
  wanted: string,
  signal: CancellationSignal,
): Promise<Result<Comparison, DomainError>> {
  const found = await checksumOf(state, copy.path, signal);
  if (found.ok) return ok({ same: found.value === wanted });
  return found.error.code === "CANCELLED" ? found : ok({ same: false, unreadable: found.error });
}

/** Whether `entry` is a file with exactly this content, a small one from the plan. */
export async function hasContent(
  state: ExecutionState,
  entry: Entry,
  content: Uint8Array,
): Promise<Result<boolean, DomainError>> {
  if (entry.kind !== "file" || entry.size !== content.byteLength) return ok(false);
  const wanted = await sha256(single(content), NEVER);
  const compared = wanted.ok ? await compareWith(state, entry, wanted.value, NEVER) : wanted;
  return compared.ok ? ok(compared.value.same) : compared;
}

async function checksumOf(
  state: ExecutionState,
  path: VfsPath,
  signal: CancellationSignal,
): Promise<Result<string, DomainError>> {
  const provider = state.provider(path);
  if (!provider.ok) return provider;
  const data: Result<ByteSource, DomainError> = await provider.value.read(path, undefined, { now: true });
  return data.ok ? sha256(data.value, signal) : data;
}
