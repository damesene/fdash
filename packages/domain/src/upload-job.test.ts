import { describe, expect, it } from "vitest";
import { type EntryName, parseEntryName } from "./entry-name.ts";
import type { JobId, UserId } from "./ids.ts";
import { transitionJob } from "./job-state-machine.ts";
import { unwrap } from "./result.ts";
import {
  createUploadJob,
  MAX_UPLOAD_ITEMS,
  type UploadRun,
  uploadFolders,
  uploadInterrupted,
} from "./upload-job.ts";
import { VfsPath } from "./vfs-path.ts";

const n = (text: string): EntryName => unwrap(parseEntryName(text));
const names = (...texts: string[]) => texts.map(n);
const target = unwrap(VfsPath.parseText("/work/src"));
const owner = "owner" as UserId;

function run(input: Partial<UploadRun>): UploadRun {
  return { target, files: [], folders: [], conflictPolicy: "ask", ...input };
}

function create(input: Partial<UploadRun>) {
  return createUploadJob({ id: "j1" as JobId, ownerId: owner, run: run(input), now: 5 });
}

describe("upload jobs", () => {
  it("are queued upload jobs whose totals count the files' bytes and the files", () => {
    const job = unwrap(
      create({
        files: [
          { path: names("a.txt"), size: 3 },
          { path: names("b.txt"), size: 4 },
        ],
      }),
    );
    expect(job).toMatchObject({ kind: "upload", status: "queued", ownerId: owner, createdAt: 5, attempt: 1 });
    expect(job.progress).toEqual({
      phase: "working",
      bytesDone: 0,
      bytesTotal: 7,
      itemsDone: 0,
      itemsTotal: 2,
    });
    expect(job.label).toEqual({
      kind: "upload",
      items: { names: names("a.txt", "b.txt"), count: 2 },
      target,
    });
  });

  it("label a dropped folder tree by its top-level names", () => {
    const job = unwrap(
      create({
        folders: [names("photos", "empty")],
        files: [
          { path: names("photos", "2026", "a.jpg"), size: 1 },
          { path: names("photos", "b.jpg"), size: 1 },
          { path: names("notes.txt"), size: 1 },
          { path: names("x.txt"), size: 1 },
        ],
      }),
    );
    expect(job.label).toEqual({
      kind: "upload",
      items: { names: names("photos", "notes.txt"), count: 3 },
      target,
    });
    expect(job.progress.itemsTotal).toBe(4);
  });

  it("create every folder once, the listed ones and those of the files, shallow ones first", () => {
    expect(
      uploadFolders({
        folders: [names("a", "empty")],
        files: [
          { path: names("a", "b", "c.txt"), size: 1 },
          { path: names("top.txt"), size: 1 },
        ],
      }),
    ).toEqual([names("a"), names("a", "empty"), names("a", "b")]);
  });

  it("refuse an empty upload, too many items, duplicates, a file that is also a folder and bad sizes", () => {
    const code = (result: ReturnType<typeof create>) => (result.ok ? "ok" : result.error.code);
    expect(code(create({}))).toBe("VALIDATION_ERROR");
    expect(code(create({ folders: [names("only-folder")] }))).toBe("ok");
    const many = Array.from({ length: MAX_UPLOAD_ITEMS + 1 }, (_, index) => ({
      path: [n(`f${index}`)],
      size: 0,
    }));
    expect(code(create({ files: many }))).toBe("VALIDATION_ERROR");
    expect(
      code(
        create({
          files: [
            { path: names("a"), size: 1 },
            { path: names("a"), size: 1 },
          ],
        }),
      ),
    ).toBe("VALIDATION_ERROR");
    expect(
      code(
        create({
          files: [
            { path: names("a"), size: 1 },
            { path: names("a", "b"), size: 1 },
          ],
        }),
      ),
    ).toBe("VALIDATION_ERROR");
    expect(code(create({ files: [{ path: names("a"), size: -1 }] }))).toBe("VALIDATION_ERROR");
    expect(code(create({ files: [{ path: names("a"), size: 1.5 }] }))).toBe("VALIDATION_ERROR");
    expect(code(create({ files: [{ path: [], size: 1 }] }))).toBe("VALIDATION_ERROR");
  });

  it("run, finish and fail through the job state machine like other jobs", () => {
    const job = unwrap(create({ files: [{ path: names("a"), size: 1 }] }));
    const running = unwrap(transitionJob(job, "running", { now: 6 }));
    expect(running.startedAt).toBe(6);
    const failed = unwrap(
      transitionJob(running, "failed", { now: 7, error: uploadInterrupted("clientGone") }),
    );
    expect(failed).toMatchObject({ status: "failed", finishedAt: 7 });
    expect(failed.error).toEqual({
      code: "UPLOAD_INTERRUPTED",
      message: "The browser stopped sending the upload",
      details: { reason: "clientGone" },
    });
  });
});
