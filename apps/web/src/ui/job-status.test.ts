import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { createI18n } from "../i18n/i18n.ts";
import { endedText, statusText } from "./job-status.ts";

const { t } = createI18n();

const queued: JobDto = {
  id: "j1",
  kind: "plan",
  status: "queued",
  label: { kind: "copy", items: { names: ["a.txt"], count: 1 } },
  progress: { phase: "scanning", bytesDone: 0, itemsDone: 0 },
  createdAt: 1,
  attempt: 1,
};

describe("statusText", () => {
  it("says a queued job waits for the application restart while one is scheduled (brief 11.11)", () => {
    expect(statusText(t, queued)).toBe("Queued");
    expect(statusText(t, { ...queued, holdReason: "restart" })).toBe("Waiting for application restart");
  });

  it("says what a finished job left undone, with a plural, and only then", () => {
    const done = (result?: JobDto["result"]): JobDto => ({
      ...queued,
      status: "succeeded",
      ...(result === undefined ? {} : { result }),
    });
    expect(statusText(t, done())).toBe("Done");
    expect(statusText(t, done({ itemsSkipped: 0 }))).toBe("Done");
    expect(statusText(t, done({ itemsSkipped: 3 }))).toBe("Done, 3 skipped");
    expect(statusText(t, done({ warnings: ["w"] }))).toBe("Done, 1 warning");
    expect(statusText(t, done({ warnings: ["v", "w"] }))).toBe("Done, 2 warnings");
    expect(endedText(t, done({ itemsSkipped: 1 }))).toBe("Done, 1 skipped: Copy · a.txt");
    expect(endedText(t, done())).toBe("Done: Copy · a.txt");
  });

  it("says why a job failed where the core tells more than the code", () => {
    const failed = (reason: string): JobDto => ({
      ...queued,
      status: "failed",
      error: { code: "IO_ERROR", message: "x", details: { path: "/e", reason } },
    });
    expect(statusText(t, failed("otherDisk"))).toContain("Another disk is connected in its place now.");
    expect(endedText(t, failed("otherDisk"))).toContain("Another disk is connected in its place now.");
    expect(statusText(t, failed("x"))).toContain(t("errors.IO_ERROR"));
  });
});
