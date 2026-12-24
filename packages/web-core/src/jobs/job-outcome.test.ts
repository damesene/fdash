import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { isPartlyDone, jobNote, jobWarnings } from "./job-outcome.ts";
import { jobTile } from "./job-tiles.ts";

const job = (status: JobDto["status"], result?: JobDto["result"]): JobDto => ({
  id: "j",
  kind: "plan",
  status,
  label: { kind: "copy", items: { names: ["a.txt"], count: 1 } },
  progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
  createdAt: 10,
  attempt: 1,
  ...(result === undefined ? {} : { result }),
});

describe("what an ended job left undone", () => {
  it("is a tile of its own kind when a job that ended well skipped items or warned", () => {
    for (const result of [{ itemsSkipped: 3 }, { warnings: ["w"] }]) {
      expect(isPartlyDone(job("succeeded", result))).toBe(true);
      expect(jobTile(job("succeeded", result))).toMatchObject({
        kind: "partlyDone",
        fraction: 1,
        endCommandId: "job.remove",
      });
    }
  });

  it("is nothing for a full success: no result, an empty one or a zero count", () => {
    for (const result of [undefined, {}, { itemsSkipped: 0, warnings: [] }]) {
      expect(jobNote(job("succeeded", result))).toBeUndefined();
      expect(jobTile(job("succeeded", result)).kind).toBe("done");
    }
  });

  it("counts the skipped items, else the warnings", () => {
    expect(jobNote(job("succeeded", { itemsSkipped: 3, warnings: ["w"] }))).toEqual({
      labelKey: "jobs.skipped",
      count: 3,
    });
    expect(jobNote(job("succeeded", { warnings: ["v", "w"] }))).toEqual({
      labelKey: "jobs.warnings",
      count: 2,
    });
  });

  it("keeps a failed or cancelled job's kind and says nothing while a job runs", () => {
    const result = { itemsSkipped: 1 };
    expect(jobTile(job("failed", result)).kind).toBe("failed");
    expect(jobTile(job("cancelled", result)).kind).toBe("cancelled");
    expect(jobNote(job("failed", result))?.count).toBe(1);
    expect(jobNote(job("cancelled", result))?.count).toBe(1);
    expect(jobNote(job("running", result))).toBeUndefined();
  });

  it("shows the first warnings and counts the rest", () => {
    expect(jobWarnings(job("succeeded"))).toEqual({ shown: [], more: 0 });
    expect(jobWarnings(job("succeeded", { warnings: ["1", "2", "3"] }))).toEqual({
      shown: ["1", "2", "3"],
      more: 0,
    });
    expect(jobWarnings(job("succeeded", { warnings: ["1", "2", "3", "4", "5"] }))).toEqual({
      shown: ["1", "2", "3"],
      more: 2,
    });
  });
});
