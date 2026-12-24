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

/**
 * Whether two items hold the same: files the same bytes, by checksum, links the same target. A link
 * without a known target and any other kind of item are never the same, because nothing shows it.
 * A cancelled job still compares the files of a group, a few megabytes, so that none stays in both
 * places; only a large file is left as it is, because the user would wait for its checksum.
 */
export async function sameContents(
  state: ExecutionState,
  one: Entry,
  other: Entry,
): Promise<Result<boolean, DomainError>> {
  if (one.kind !== other.kind) return ok(false);
  if (one.kind === "symlink") {
    const target = one.symlink?.target;
    return ok(target !== undefined && other.symlink?.target?.equals(target) === true);
  }
  if (one.kind !== "file" || one.size !== other.size) return ok(false);
  const signal = (one.size ?? 0) <= GROUP_BYTES ? NEVER : state.input.signal;
  const first = await checksumOf(state, one.path, signal);
  if (!first.ok) return first;
  const second = await checksumOf(state, other.path, signal);
  return second.ok ? ok(first.value === second.value) : second;
}

/** Whether `entry` is a file with exactly this content, a small one from the plan. */
export async function hasContent(
  state: ExecutionState,
  entry: Entry,
  content: Uint8Array,
): Promise<Result<boolean, DomainError>> {
  if (entry.kind !== "file" || entry.size !== content.byteLength) return ok(false);
  const wanted = await sha256(single(content), NEVER);
  if (!wanted.ok) return wanted;
  const found = await checksumOf(state, entry.path, NEVER);
  return found.ok ? ok(found.value === wanted.value) : found;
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
