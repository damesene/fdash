import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { jobTile } from "./job-tiles.ts";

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

describe("upload job tiles (ADR-0029)", () => {
  const upload = (status: JobDto["status"], extra: Partial<JobDto> = {}) =>
    job(status, {
      kind: "upload",
      label: {
        kind: "upload",
        items: { names: ["a.txt", "b.txt"], count: 2 },
        target: { rootId: "w", segments: [] },
      },
      progress: { phase: "working", bytesDone: 25, bytesTotal: 100, itemsDone: 1, itemsTotal: 2 },
      ...extra,
    });

  it("run with their received bytes as the fill and an X that cancels", () => {
    expect(jobTile(upload("running"))).toMatchObject({
      kind: "running",
      fraction: 0.25,
      endCommandId: "job.cancel",
      label: { kind: "upload" },
    });
  });

  it("offer no Retry when they fail: the bytes were in the browser, the files must be uploaded again", () => {
    const failed = jobTile(
      upload("failed", {
        error: { code: "UPLOAD_INTERRUPTED", message: "gone", details: { reason: "clientGone" } },
      }),
    );
    expect(failed).toMatchObject({ kind: "failed", endCommandId: "job.remove" });
    expect(failed.leadCommandId).toBeUndefined();
  });

  it("end done or cancelled like other jobs", () => {
    expect(jobTile(upload("succeeded"))).toMatchObject({
      kind: "done",
      fraction: 1,
      endCommandId: "job.remove",
    });
    expect(jobTile(upload("cancelled"))).toMatchObject({ kind: "cancelled", endCommandId: "job.remove" });
  });
});
