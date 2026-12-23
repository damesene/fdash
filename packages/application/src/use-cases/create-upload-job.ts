import {
  createUploadJob,
  type DomainError,
  displayName,
  domainError,
  type EntryName,
  err,
  type Job,
  type JobId,
  type NameRules,
  nameProblem,
  ok,
  type Result,
  safeName,
  type UploadRun,
  type UserIdentity,
  uploadFolders,
  type VfsPath,
} from "@fdash-app/domain";
import type { UploadScheduler } from "../ports/upload-scheduler.ts";
import type { VfsProvider } from "../ports/vfs-provider.ts";
import type { JobDeps } from "./job-deps.ts";

/** What creating an upload led to: the job, or the files whose names exist (policy `ask`). */
export type CreateUploadOutcome =
  | { readonly kind: "started"; readonly job: Job }
  /** Indexes in `files` of the files whose names exist; nothing was created. */
  | { readonly kind: "exists"; readonly files: readonly number[] };

type CreateUploadDeps = Pick<JobDeps, "resolver" | "access" | "ids" | "clock" | "limits"> & {
  readonly uploads: UploadScheduler;
};

const keyOf = (path: readonly EntryName[]): string => JSON.stringify(path);

/**
 * Starts an upload as one job (owner decision 2026-12-21, ADR-0029): the files and folders of one
 * user action into `target`. Before anything is written it checks access, the size limit and the
 * names: a name the target root cannot store is `INVALID_NAME` (G45), a folder whose name a file
 * takes is `ALREADY_EXISTS`; with policy `ask` existing file
 * names are answered as `exists`, so the client asks the user before any byte moves (and starts
 * again with `overwrite` or `rename`, or without those files). Then the folders are created and
 * the job starts; its files come with `SendUploadFile`.
 */
export class CreateUploadJob {
  readonly #deps: CreateUploadDeps;

  constructor(deps: CreateUploadDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, run: UploadRun): Promise<Result<CreateUploadOutcome, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "write", { kind: "path", path: run.target });
    if (!allowed.ok) return allowed;
    const job = createUploadJob({
      id: this.#deps.ids.next() as JobId,
      ownerId: identity.id,
      run,
      now: this.#deps.clock.now(),
    });
    if (!job.ok) return job;
    const maxBytes = this.#deps.limits.maxUploadBytes;
    const tooLarge = run.files.findIndex((file) => file.size > maxBytes);
    if (tooLarge >= 0) {
      return err(
        domainError("VALIDATION_ERROR", "The file is larger than uploads allow", {
          reason: "tooLarge",
          maxBytes,
          index: tooLarge,
        }),
      );
    }
    const provider = await this.#writableFolder(run.target);
    if (!provider.ok) return provider;
    const refused = refusedName(run, provider.value.capabilities().nameRules);
    if (refused !== undefined) return err(refused);
    const folders = await this.#newFolders(provider.value, run);
    if (!folders.ok) return folders;
    if (run.conflictPolicy === "ask") {
      const existing = await this.#existingFiles(provider.value, run, folders.value);
      if (!existing.ok) return existing;
      if (existing.value.length > 0) return ok({ kind: "exists", files: existing.value });
    }
    const created = await this.#createFolders(identity, provider.value, run.target, folders.value);
    if (!created.ok) return created;
    const started = await this.#deps.uploads.startUpload(job.value, run);
    return started.ok ? ok({ kind: "started", job: started.value }) : started;
  }

  async #writableFolder(target: VfsPath): Promise<Result<VfsProvider, DomainError>> {
    const provider = await this.#deps.resolver.provider(target);
    if (!provider.ok) return provider;
    if (!provider.value.capabilities().writable) {
      return err(domainError("ROOT_READ_ONLY", "This folder is read-only", { path: target.toString() }));
    }
    const folder = await provider.value.stat(target);
    if (!folder.ok) return folder;
    if (folder.value.kind !== "directory") {
      return err(domainError("NOT_A_DIRECTORY", "Not a folder", { path: target.toString() }));
    }
    return provider;
  }

  /**
   * The folders of the upload that do not exist yet, shallow ones first. Below a new folder
   * nothing exists, so only folders in existing ones are looked at; a folder whose name an item
   * other than a folder takes is `ALREADY_EXISTS`.
   */
  async #newFolders(
    provider: VfsProvider,
    run: UploadRun,
  ): Promise<Result<(readonly EntryName[])[], DomainError>> {
    const created: (readonly EntryName[])[] = [];
    const isNew = new Set<string>();
    for (const folder of uploadFolders(run)) {
      if (isNew.has(keyOf(folder.slice(0, -1)))) {
        isNew.add(keyOf(folder));
        created.push(folder);
        continue;
      }
      const path = below(run.target, folder);
      const found = await provider.stat(path);
      if (found.ok && found.value.kind === "directory") continue;
      if (found.ok) {
        return err(
          domainError("ALREADY_EXISTS", "An item that is not a folder has this name", {
            path: path.toString(),
          }),
        );
      }
      if (found.error.code !== "NOT_FOUND") return found;
      isNew.add(keyOf(folder));
      created.push(folder);
    }
    return ok(created);
  }

  /** Indexes of the files whose names exist (in folders that exist already). */
  async #existingFiles(
    provider: VfsProvider,
    run: UploadRun,
    newFolders: readonly (readonly EntryName[])[],
  ): Promise<Result<number[], DomainError>> {
    const isNew = new Set(newFolders.map(keyOf));
    const existing: number[] = [];
    for (const [index, file] of run.files.entries()) {
      if (isNew.has(keyOf(file.path.slice(0, -1)))) continue;
      const found = await provider.stat(below(run.target, file.path));
      if (found.ok) existing.push(index);
      else if (found.error.code !== "NOT_FOUND") return found;
    }
    return ok(existing);
  }

  async #createFolders(
    identity: UserIdentity,
    provider: VfsProvider,
    target: VfsPath,
    folders: readonly (readonly EntryName[])[],
  ): Promise<Result<void, DomainError>> {
    for (const folder of folders) {
      const path = below(target, folder);
      const allowed = await this.#deps.access.check(identity, "write", { kind: "path", path });
      if (!allowed.ok) return allowed;
      const made = await provider.mkdir(path);
      // Made meanwhile by someone else: it is there, which is all the upload needs.
      if (!made.ok && made.error.code !== "ALREADY_EXISTS") return made;
    }
    return ok();
  }
}

/**
 * The first name of the upload the target root cannot store (G45), as `INVALID_NAME`, found before
 * anything is created. An upload has no question in a running job (the bytes wait in the
 * browser, ADR-0029), so the client shows the error with the suggested name.
 */
function refusedName(run: UploadRun, rules: NameRules | undefined): DomainError | undefined {
  if (rules === undefined) return undefined;
  for (const path of [...uploadFolders(run), ...run.files.map((file) => file.path)]) {
    for (const [depth, name] of path.entries()) {
      const problem = nameProblem(name, rules);
      if (problem === undefined) continue;
      return domainError("INVALID_NAME", "The target cannot store this name", {
        path: below(run.target, path.slice(0, depth + 1)).toString(),
        problem,
        suggestedName: displayName(safeName(name, rules)),
      });
    }
  }
  return undefined;
}

function below(target: VfsPath, path: readonly EntryName[]): VfsPath {
  return path.reduce((folder, name) => folder.child(name), target);
}
