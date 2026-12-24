import {
  type DomainError,
  displayName,
  domainError,
  type Entry,
  type EntryName,
  err,
  isUploadTempFileName,
  nameProblem,
  numberedName,
  ok,
  parseEntryName,
  type Result,
  safeName,
  type UserIdentity,
  uploadTempFileName,
  type VfsPath,
} from "@fdash-app/domain";
import { listAllEntries } from "../listing-pages.ts";
import type { CancellationSignal } from "../ports/cancellation-signal.ts";
import { type ByteSource, ByteSourceError, type VfsProvider } from "../ports/vfs-provider.ts";
import type { JobDeps } from "./job-deps.ts";

export interface UploadRequest {
  readonly dir: VfsPath;
  readonly name: EntryName;
  readonly data: ByteSource;
  /** `fail` refuses an existing file, `rename` picks `name (2).ext`, `overwrite` replaces a file. */
  readonly conflict: "fail" | "overwrite" | "rename";
  readonly signal?: CancellationSignal;
  /**
   * The exact size the client announced (an upload job's declared size, a `Content-Length`):
   * more than the limit is refused before anything is written, and a stream that ends with a
   * different number of bytes is refused (`VALIDATION_ERROR`, reason `sizeMismatch`).
   */
  readonly expectedBytes?: number;
}

type UploadDeps = Pick<JobDeps, "resolver" | "access" | "ids" | "limits" | "clock">;

/** Numbered names tried for `rename` before giving up. */
const MAX_NUMBERED_NAMES = 10_000;

/** Times the final rename is tried again with the next free number when another file took the name. */
const MAX_RENAME_RETRIES = 20;

/** A leftover temporary upload file this old (by mtime) is removed (C-7). */
export const STALE_UPLOAD_MS = 60 * 60 * 1000;

/** Folders checked for leftover temporary files are remembered up to this many, then forgotten. */
const MAX_SWEPT_FOLDERS = 10_000;

/**
 * Writes an uploaded file (brief 7.1: uploads are streamed by the server, not a job). The bytes go
 * to a temporary `.fdash-upload-<id>` file in the folder, renamed to the final name only when
 * complete, so a broken upload never leaves a half file under the real name. Larger than the
 * configured limit is `VALIDATION_ERROR` with reason `tooLarge` and the limit as `maxBytes`:
 * refused at once when the announced size is larger, else cut off when the stream passes it, its
 * temporary file removed.
 *
 * With `rename`, a name taken by another file while the bytes were streamed moves the upload to
 * the next free number instead of losing it. Temporary files left by uploads cut off by a crash are
 * removed from a folder the first time this process uploads into it, when older than
 * {@link STALE_UPLOAD_MS} and not in use.
 */
export class UploadFile {
  readonly #deps: UploadDeps;
  /** Temporary file names of uploads in progress in this process. */
  readonly #inFlight = new Set<string>();
  /** Folders already checked for leftover temporary files since this process started. */
  readonly #swept = new Set<string>();

  constructor(deps: UploadDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, request: UploadRequest): Promise<Result<Entry, DomainError>> {
    const { dir, name } = request;
    const allowed = await this.#deps.access.check(identity, "write", { kind: "path", path: dir.child(name) });
    if (!allowed.ok) return allowed;
    const { maxUploadBytes } = this.#deps.limits;
    if (request.expectedBytes !== undefined && request.expectedBytes > maxUploadBytes) {
      return err(tooLarge(maxUploadBytes));
    }
    const provider = await this.#deps.resolver.provider(dir);
    if (!provider.ok) return provider;
    // A name the root cannot store (G45) is refused before anything is written, as upload jobs do.
    const rules = provider.value.capabilities().nameRules;
    const problem = rules === undefined ? undefined : nameProblem(name, rules);
    if (rules !== undefined && problem !== undefined) {
      return err(
        domainError("INVALID_NAME", "The target cannot store this name", {
          path: dir.child(name).toString(),
          problem,
          suggestedName: displayName(safeName(name, rules)),
        }),
      );
    }
    const folder = await provider.value.stat(dir);
    if (!folder.ok) return folder;
    if (folder.value.kind !== "directory") {
      return err(domainError("NOT_A_DIRECTORY", "Not a folder", { path: dir.toString() }));
    }
    const target = await this.#target(provider.value, dir, name, request.conflict);
    if (!target.ok) return target;
    if (!target.value.equals(dir.child(name))) {
      // A renamed upload needs write access under its new name too.
      const renamed = await this.#deps.access.check(identity, "write", { kind: "path", path: target.value });
      if (!renamed.ok) return renamed;
    }
    const temporary = parseEntryName(uploadTempFileName(this.#deps.ids.next()));
    if (!temporary.ok) return temporary;
    const partial = dir.child(temporary.value);
    this.#inFlight.add(temporary.value);
    try {
      const placed = await this.#writeAndPlace(identity, provider.value, partial, target.value, request);
      if (!placed.ok) {
        await provider.value.remove(partial, { recursive: false });
        return placed;
      }
      return await provider.value.stat(placed.value);
    } finally {
      this.#inFlight.delete(temporary.value);
      await this.#sweepLeftovers(provider.value, dir);
    }
  }

  /** Streams the bytes to `partial` and renames it into place; answers the final path. */
  async #writeAndPlace(
    identity: UserIdentity,
    provider: VfsProvider,
    partial: VfsPath,
    target: VfsPath,
    request: UploadRequest,
  ): Promise<Result<VfsPath, DomainError>> {
    const written = await provider.write(
      partial,
      limited(request.data, this.#deps.limits.maxUploadBytes, request.expectedBytes),
      {
        overwrite: false,
        ...(request.signal === undefined ? {} : { signal: request.signal }),
      },
    );
    if (!written.ok) return written;
    let current = target;
    for (let attempt = 0; ; attempt += 1) {
      const placed = await provider.rename(partial, current, { overwrite: request.conflict === "overwrite" });
      if (placed.ok) return ok(current);
      if (request.conflict !== "rename" || placed.error.code !== "ALREADY_EXISTS") return placed;
      if (attempt >= MAX_RENAME_RETRIES) return placed;
      // Another file took the name during the upload: take the next free number.
      const next = await this.#target(provider, request.dir, request.name, "rename");
      if (!next.ok) return next;
      const allowed = await this.#deps.access.check(identity, "write", { kind: "path", path: next.value });
      if (!allowed.ok) return allowed;
      current = next.value;
    }
  }

  /**
   * Removes temporary files of uploads that ended without cleaning up (a crash or a kill), once per
   * folder per process. Only files named exactly `.fdash-upload-<id>`, older than
   * {@link STALE_UPLOAD_MS} and not written by an upload in progress are removed; failures are
   * ignored, the upload itself is already done.
   */
  async #sweepLeftovers(provider: VfsProvider, dir: VfsPath): Promise<void> {
    const key = dir.toString();
    if (this.#swept.has(key)) return;
    if (this.#swept.size >= MAX_SWEPT_FOLDERS) this.#swept.clear();
    this.#swept.add(key);
    const listed = await listAllEntries(provider, dir, { childCounts: false });
    if (!listed.ok) return;
    const now = this.#deps.clock.now();
    for (const entry of listed.value) {
      if (
        entry.kind === "file" &&
        isUploadTempFileName(entry.name) &&
        !this.#inFlight.has(entry.name) &&
        now - entry.mtimeMs > STALE_UPLOAD_MS
      ) {
        await provider.remove(entry.path, { recursive: false });
      }
    }
  }

  async #target(
    provider: VfsProvider,
    dir: VfsPath,
    name: EntryName,
    conflict: UploadRequest["conflict"],
  ): Promise<Result<VfsPath, DomainError>> {
    const wanted = dir.child(name);
    const existing = await provider.stat(wanted);
    if (!existing.ok) return existing.error.code === "NOT_FOUND" ? ok(wanted) : existing;
    if (conflict === "overwrite" && existing.value.kind === "file") return ok(wanted);
    if (conflict !== "rename") {
      return err(domainError("ALREADY_EXISTS", "An item with this name exists", { path: wanted.toString() }));
    }
    for (let n = 2; n < MAX_NUMBERED_NAMES; n += 1) {
      const candidate = dir.child(numberedName(name, n));
      const taken = await provider.stat(candidate);
      if (!taken.ok && taken.error.code === "NOT_FOUND") return ok(candidate);
      if (!taken.ok) return taken;
    }
    return err(domainError("ALREADY_EXISTS", "No free numbered name was found", { path: wanted.toString() }));
  }
}

/** The answer to a file larger than uploads allow. */
function tooLarge(maxBytes: number): DomainError {
  return domainError("VALIDATION_ERROR", "The file is larger than uploads allow", {
    reason: "tooLarge",
    maxBytes,
  });
}

/**
 * Passes `source` on and stops it with an error as soon as it passes `maxBytes` or the announced
 * `expectedBytes`, or when it ends short of `expectedBytes`; the write fails then and its
 * temporary file is removed.
 */
async function* limited(source: ByteSource, maxBytes: number, expectedBytes: number | undefined): ByteSource {
  let total = 0;
  for await (const chunk of source) {
    total += chunk.byteLength;
    if (total > maxBytes) throw new ByteSourceError(tooLarge(maxBytes));
    if (expectedBytes !== undefined && total > expectedBytes)
      throw new ByteSourceError(sizeMismatch(expectedBytes));
    yield chunk;
  }
  if (expectedBytes !== undefined && total !== expectedBytes)
    throw new ByteSourceError(sizeMismatch(expectedBytes));
}

function sizeMismatch(expectedBytes: number): DomainError {
  return domainError("VALIDATION_ERROR", "The upload's bytes differ from its announced size", {
    reason: "sizeMismatch",
    expectedBytes,
  });
}
