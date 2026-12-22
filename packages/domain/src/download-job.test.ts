import { describe, expect, it } from "vitest";
import {
  createDownloadJob,
  type DownloadRun,
  downloadFileName,
  downloadInterrupted,
  downloadPlan,
} from "./download-job.ts";
import { type EntryName, parseEntryName } from "./entry-name.ts";
import type { JobId, PlanId, ProviderId, UserId } from "./ids.ts";
import { transitionJob } from "./job-state-machine.ts";
import { unwrap } from "./result.ts";
import { VfsPath } from "./vfs-path.ts";

const n = (text: string): EntryName => unwrap(parseEntryName(text));
const path = (text: string) => unwrap(VfsPath.parseText(text));
const owner = "owner" as UserId;

function run(sources: readonly VfsPath[]): DownloadRun {
  return {
    pluginId: "archive-zip",
    operationId: "pack",
    sources,
    fileName: n("photos.zip"),
    mime: "application/zip",
  };
}

const create = (sources: readonly VfsPath[]) =>
  createDownloadJob({ id: "j1" as JobId, ownerId: owner, run: run(sources), now: 7 });

describe("download jobs", () => {
  it("are queued download jobs without a plan, labelled with the items and the file name", () => {
    const job = unwrap(create([path("/media/photos")]));
    expect(job).toMatchObject({
      kind: "download",
      status: "queued",
      ownerId: owner,
      createdAt: 7,
      attempt: 1,
    });
    expect(job.plan).toBeUndefined();
    expect(job.label).toEqual({
      kind: "download",
      items: { names: ["photos"], count: 1 },
      fileName: "photos.zip",
    });
    // A queued download starts like any job and can be cancelled before it does.
    expect(transitionJob(job, "running", { now: 8 }).ok).toBe(true);
    expect(transitionJob(job, "cancelled", { now: 8 }).ok).toBe(true);
  });

  it("refuses no items, a root, items of different folders and an item named twice", () => {
    const problem = (sources: readonly VfsPath[]) => {
      const created = create(sources);
      return created.ok ? undefined : created.error.message;
    };
    expect(problem([])).toBe("A download needs at least one item");
    expect(problem([path("/media")])).toBe("A root cannot be downloaded as one file");
    expect(problem([path("/media/a/x"), path("/media/b/y")])).toBe(
      "The items of a download must be in one folder",
    );
    expect(problem([path("/media/a/x"), path("/other/a/x")])).toBe(
      "The items of a download must be in one folder",
    );
    expect(problem([path("/media/a/x"), path("/media/a/x")])).toBe("A download names an item twice");
    expect(problem([path("/media/a/x"), path("/media/a/y")])).toBeUndefined();
  });

  it("names the file after the one item, or after the folder of several items", () => {
    const name = (sources: readonly VfsPath[]) => unwrap(downloadFileName(sources, ".zip"));
    expect(name([path("/media/photos")])).toBe("photos.zip");
    expect(name([path("/media/photos/a.jpg"), path("/media/photos/b.jpg")])).toBe("photos.zip");
    // Several items of a root: the root's id.
    expect(name([path("/media/a"), path("/media/b")])).toBe("media.zip");
    // Several items at the top of an opened archive: the archive's name without its extension.
    const archive = unwrap(
      VfsPath.mountRoot({ source: path("/media/backup.zip"), providerId: "archive-zip.zip" as ProviderId }),
    );
    expect(name([archive.child(n("a")), archive.child(n("b"))])).toBe("backup.zip");
    expect(downloadFileName([], ".zip").ok).toBe(false);
  });

  it("runs one plugin operation with the items as inputs and no declared outputs", () => {
    const sources = [path("/media/photos/a.jpg"), path("/media/photos/b.jpg")];
    const plan = downloadPlan("p1" as PlanId, run(sources));
    expect(plan.origin).toEqual({ kind: "plugin", pluginId: "archive-zip" });
    expect(plan.operations).toEqual([
      {
        type: "pluginOperation",
        pluginId: "archive-zip",
        operationId: "pack",
        input: null,
        inputs: sources,
        declaredOutputs: [],
      },
    ]);
  });

  it("fails an interrupted download with its reason", () => {
    expect(downloadInterrupted("serverRestarted")).toMatchObject({
      code: "DOWNLOAD_INTERRUPTED",
      details: { reason: "serverRestarted" },
    });
    expect(downloadInterrupted("notFetched").message).toBe("The browser did not fetch the download");
  });
});
