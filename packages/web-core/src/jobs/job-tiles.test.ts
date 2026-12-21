import type { JobDto } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import { jobTile, jobTime, waitingTile } from "./job-tiles.ts";

const job = (status: JobDto["status"], times: Partial<JobDto> = {}): JobDto => ({
  id: "j",
  kind: "plan",
  status,
  label: { kind: "copy", items: { names: ["a.txt"], count: 1 } },
  progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
  createdAt: 10,
  attempt: 1,
  ...times,
});

describe("job time", () => {
  it("is when a finished job ended, a running one started and a waiting one was created", () => {
    for (const status of ["succeeded", "failed", "interrupted", "cancelled"] as const) {
      expect(jobTime(job(status, { startedAt: 20, finishedAt: 30 })), status).toBe(30);
    }
    for (const status of ["running", "waitingInput", "cancelling"] as const) {
      expect(jobTime(job(status, { startedAt: 20 })), status).toBe(20);
    }
    expect(jobTime(job("queued"))).toBe(10);
    expect(jobTime(job("draft"))).toBe(10);
    // A started copy draft keeps the time it was created until it runs.
    expect(jobTime(job("running"))).toBe(10);
    expect(jobTime(job("cancelled"))).toBe(10);
  });

  it("goes with every tile", () => {
    expect(jobTile(job("succeeded", { startedAt: 20, finishedAt: 30 })).time).toBe(30);
    expect(waitingTile({ jobId: "d", label: job("draft").label, createdAt: 5 }).time).toBe(5);
  });
});
