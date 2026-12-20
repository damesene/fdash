import { describe, expect, it } from "vitest";
import type { JobId } from "./ids.ts";
import { isPartialFileFor, partialFileName } from "./partial-file.ts";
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
});
