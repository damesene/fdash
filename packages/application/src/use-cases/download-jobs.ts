import {
  createDownloadJob,
  type DomainError,
  type DownloadRun,
  domainError,
  downloadFileName,
  err,
  type Job,
  type JobId,
  ok,
  type Result,
  type UserIdentity,
  type VfsPath,
} from "@fdash-app/domain";
import type { PluginDownloadRole, PluginOperationDeclaration } from "../plugins.ts";
import type { DownloadFile, DownloadScheduler } from "../ports/download-scheduler.ts";
import type { JobDeps } from "./job-deps.ts";
import { ownJob } from "./job-queries.ts";

/** What a download packs and which plugin operation packs it (ADR-0033). */
export interface DownloadRequest {
  readonly sources: readonly VfsPath[];
  readonly pluginId: string;
  readonly operationId: string;
}

type DownloadDeps = Pick<JobDeps, "resolver" | "access" | "ids" | "clock"> & {
  readonly downloads: DownloadScheduler;
  readonly plugins: {
    operations(): Promise<Result<readonly PluginOperationDeclaration[], DomainError>>;
  };
};

/**
 * Creates a download of folders or several items as one file (ADR-0033): the user may read every
 * item, each exists, and the chosen plugin is enabled and declares the download role for the
 * operation. The job waits for its browser to fetch it (`OpenDownload`).
 */
export class CreateDownloadJob {
  readonly #deps: DownloadDeps;

  constructor(deps: DownloadDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, request: DownloadRequest): Promise<Result<Job, DomainError>> {
    for (const path of request.sources) {
      const allowed = await this.#deps.access.check(identity, "read", { kind: "path", path });
      if (!allowed.ok) return allowed;
    }
    const role = await this.#role(request);
    if (!role.ok) return role;
    for (const path of request.sources) {
      const provider = await this.#deps.resolver.provider(path);
      if (!provider.ok) return provider;
      const found = await provider.value.stat(path);
      if (!found.ok) return found;
    }
    const fileName = downloadFileName(request.sources, role.value.extension);
    if (!fileName.ok) return fileName;
    const run: DownloadRun = { ...request, fileName: fileName.value, mime: role.value.mime };
    const job = createDownloadJob({
      id: this.#deps.ids.next() as JobId,
      ownerId: identity.id,
      run,
      now: this.#deps.clock.now(),
    });
    if (!job.ok) return job;
    return this.#deps.downloads.createDownload(job.value, run);
  }

  async #role(request: DownloadRequest): Promise<Result<PluginDownloadRole, DomainError>> {
    const operations = await this.#deps.plugins.operations();
    if (!operations.ok) return operations;
    const operation = operations.value.find(
      (declared) => declared.pluginId === request.pluginId && declared.operationId === request.operationId,
    );
    if (operation?.download === undefined) {
      return err(
        domainError("NOT_FOUND", "No enabled plugin offers this download format", {
          pluginId: request.pluginId,
          operationId: request.operationId,
        }),
      );
    }
    return ok(operation.download);
  }
}

type OpenDownloadDeps = Pick<JobDeps, "jobs" | "access" | "scheduler"> & {
  readonly downloads: DownloadScheduler;
};

/**
 * The browser fetches its download (ADR-0033): the job must be the user's and controllable by
 * them, since fetching starts it. Answers the file whose bytes the response streams.
 */
export class OpenDownload {
  readonly #deps: OpenDownloadDeps;

  constructor(deps: OpenDownloadDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: JobId): Promise<Result<DownloadFile, DomainError>> {
    const owned = await ownJob(this.#deps, identity, id, "control");
    if (!owned.ok) return owned;
    if (owned.value.job.kind !== "download") {
      return err(domainError("NOT_FOUND", "Download not found", { jobId: id }));
    }
    return this.#deps.downloads.claimDownload(id, identity.id);
  }
}
