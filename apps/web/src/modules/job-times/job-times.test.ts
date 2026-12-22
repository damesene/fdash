import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { createFormatters } from "../../features/panel/format.ts";
import { JOB_TIMES_WEB_MODULE } from "./index.ts";

const DAY = 24 * 60 * 60 * 1000;

describe("job times", () => {
  it("add when a job ran to its row: the time alone today, the day too before", () => {
    const formats = createFormatters({ sizeFormat: "binary", dateFormat: "iso" });
    const instance = JOB_TIMES_WEB_MODULE.create(undefined as never);
    const now = Date.UTC(2026, 11, 22, 12, 0);
    const job = (finishedAt: number): JobDto => ({
      id: "j",
      kind: "plan",
      status: "succeeded",
      label: { kind: "copy", items: { names: ["a.txt"], count: 1 } },
      progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
      createdAt: finishedAt - 1000,
      finishedAt,
      attempt: 1,
    });
    const today = instance.jobDetail?.({ job: job(now - 60_000), formats, now });
    const before = instance.jobDetail?.({ job: job(now - 3 * DAY), formats, now });
    expect(today).toBe(formats.shortDate(now - 60_000, now));
    expect(before).toBe(formats.shortDate(now - 3 * DAY, now));
    expect(before).not.toBe(today);
    expect(before?.length).toBeGreaterThan(today?.length ?? 0);
  });
});
