import { describe, expect, it } from "vitest";
import type { JobId } from "./ids.ts";
import {
  isPartialFileFor,
  isUploadTempFileName,
  partialFileName,
  uploadTempFileName,
} from "./partial-file.ts";
import { unwrap } from "./result.ts";
import { VfsPath } from "./vfs-path.ts";

const job = "job-1" as JobId;
const p = (text: string) => unwrap(VfsPath.parseText(text));

describe("partial files", () => {
  it("names one partial file per output of a plugin operation step", () => {
    expect(partialFileName(job, 3, 2)).toBe(".fdash-partial-job-1-3-2");
    expect(isPartialFileFor(p(`media:/out/${partialFileName(job, 3, 2)}`), job)).toBe(true);
    expect(isPartialFileFor(p("media:/out/.fdash-partial-job-1-3-2-1"), job)).toBe(false);
    expect(isPartialFileFor(p("media:/out/.fdash-partial-job-1-3-"), job)).toBe(false);
  });

  it("recognises only this job's temporary files", () => {
    expect(isPartialFileFor(p(`media:/dir/${partialFileName(job, 7)}`), job)).toBe(true);
    expect(isPartialFileFor(p("media:/dir/.fdash-partial-job-2-7"), job)).toBe(false);
    expect(isPartialFileFor(p("media:/dir/.fdash-partial-job-1-7x"), job)).toBe(false);
    expect(isPartialFileFor(p("media:/fdash.db"), job)).toBe(false);
    expect(isPartialFileFor(p("media:/"), job)).toBe(false);
  });

  it("recognises exactly the temporary file names of uploads", () => {
    expect(isUploadTempFileName(uploadTempFileName("0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"))).toBe(true);
    expect(isUploadTempFileName(".fdash-upload-id_1")).toBe(true);
    for (const name of [
      ".fdash-upload-",
      ".fdash-upload-a.txt",
      ".fdash-upload-a b",
      "fdash-upload-a",
      "x.fdash-upload-a",
    ]) {
      expect(isUploadTempFileName(name)).toBe(false);
    }
    expect(isUploadTempFileName(`.fdash-upload-${"a".repeat(65)}`)).toBe(false);
  });
});
