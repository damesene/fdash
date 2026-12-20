import {
  type DomainError,
  domainError,
  type Entry,
  type EntryName,
  err,
  numberedName,
  ok,
  parseEntryName,
  type Result,
  type UserIdentity,
  type VfsPath,
} from "@fdash/domain";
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
}

type UploadDeps = Pick<JobDeps, "resolver" | "access" | "ids" | "limits">;

/** Numbered names tried for `rename` before giving up. */
const MAX_NUMBERED_NAMES = 10_000;

/**
 * Writes an uploaded file (brief 7.1: uploads are streamed by the server, not a job). The bytes go
 * to a temporary `.fdash-upload-<id>` file in the folder, renamed to the final name only when
 * complete, so a broken upload never leaves a half file under the real name. Larger than the
 * configured limit is `VALIDATION_ERROR` with reason `tooLarge`.
 */
export class UploadFile {
  readonly #deps: UploadDeps;

  constructor(deps: UploadDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, request: UploadRequest): Promise<Result<Entry, DomainError>> {
    const { dir, name } = request;
    const allowed = await this.#deps.access.check(identity, "write", { kind: "path", path: dir.child(name) });
    if (!allowed.ok) return allowed;
    const provider = await this.#deps.resolver.provider(dir);
    if (!provider.ok) return provider;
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
    const temporary = parseEntryName(`.fdash-upload-${this.#deps.ids.next()}`);
    if (!temporary.ok) return temporary;
    const partial = dir.child(temporary.value);
    const written = await provider.value.write(
      partial,
      limited(request.data, this.#deps.limits.maxUploadBytes),
      {
        overwrite: false,
        ...(request.signal === undefined ? {} : { signal: request.signal }),
      },
    );
    const placed = written.ok
      ? await provider.value.rename(partial, target.value, { overwrite: request.conflict === "overwrite" })
      : written;
    if (!placed.ok) {
      await provider.value.remove(partial, { recursive: false });
      return placed;
    }
    return provider.value.stat(target.value);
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

async function* limited(source: ByteSource, maxBytes: number): ByteSource {
  let total = 0;
  for await (const chunk of source) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      throw new ByteSourceError(
        domainError("VALIDATION_ERROR", "The file is larger than uploads allow", {
          reason: "tooLarge",
          maxBytes,
        }),
      );
    }
    yield chunk;
  }
}
