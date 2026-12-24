import * as domain from "@fdash-app/domain";
import type { Calls } from "../lines.ts";
import { jobIds } from "./job-maker.ts";
import type { DomainMaker } from "./maker.ts";
import { domainCalls, type Many } from "./plain.ts";

/** Uploads and downloads. */
export function transferCalls(many: Many): Calls[] {
  return [
    domainCalls("uploadJob", many("uploads", uploadRun, 3), (run) => ({
      folders: domain.uploadFolders(run),
      label: domain.uploadLabel(run),
      job: domain.createUploadJob({ ...jobIds, run }),
    })),
    domainCalls("uploadInterrupted", ["clientGone", "serverRestarted", "stalled"] as const, (reason) =>
      domain.uploadInterrupted(reason),
    ),
    domainCalls("downloadJob", many("downloads", downloadRun, 2), (run) => ({
      job: domain.createDownloadJob({ ...jobIds, run }),
      plan: domain.downloadPlan("plan-5" as domain.PlanId, run),
    })),
    domainCalls(
      "downloadFileName",
      many(
        "download names",
        (maker) => [sources(maker), maker.random.pick([".zip", ".tar.gz", ""])] as const,
        3,
      ),
      ([paths, extension]) => domain.downloadFileName(paths, extension),
    ),
    domainCalls("downloadInterrupted", ["serverRestarted", "notFetched"] as const, (reason) =>
      domain.downloadInterrupted(reason),
    ),
  ];
}

/** Names of a path below the target, almost always with at least one. */
const below = (maker: DomainMaker, most: number) => {
  const names = maker.names(most);
  return names.length > 0 || maker.random.chance(0.1) ? names : [maker.smallName()];
};

const uploadRun = (maker: DomainMaker): domain.UploadRun => ({
  target: maker.path(),
  files: maker.list(3, () => ({
    path: below(maker, 3),
    size: maker.random.pick([0, 1, 5_000_000_000, 2 ** 52]),
  })),
  folders: maker.list(2, () => below(maker, 2)),
  conflictPolicy: maker.random.pick(["ask", "overwrite", "rename"]),
});

/** Items of one folder, or of any. */
function sources(maker: DomainMaker): domain.VfsPath[] {
  const folder = maker.random.chance(0.4) ? maker.path(2).rootPath : maker.path(2);
  const near = maker.random.chance(0.8);
  return maker.list(3, () => (near ? folder.child(maker.smallName()) : maker.path()));
}

const downloadRun = (maker: DomainMaker): domain.DownloadRun => ({
  pluginId: "acme",
  operationId: "pack",
  sources: sources(maker),
  fileName: maker.name(),
  mime: "application/zip",
});
