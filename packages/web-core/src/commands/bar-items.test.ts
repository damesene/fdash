import { describe, expect, it } from "vitest";
import type { JobsSummary } from "../jobs/job-cards.ts";
import {
  FUNCTION_KEY_ENTRIES,
  functionKeyItems,
  HEADER_ENTRIES,
  headerItems,
  jobsHeaderItem,
} from "./bar-items.ts";

const NO_JOBS: JobsSummary = { active: 0, queued: 0, waiting: 0, failed: 0 };

describe("bar items", () => {
  it("lists the header's commands in order with their enablement", () => {
    const items = headerItems((id) => id !== "settings.open");
    expect(items.map((item) => item.commandId)).toEqual(["file.upload", "settings.open"]);
    expect(items.map((item) => item.enabled)).toEqual([true, false]);
    expect(items[0]?.labelKey).toBe("app.upload");
  });

  it("offers no bookmarks, and no jobs button while the jobs list holds nothing (owner decisions)", () => {
    for (const summary of [undefined, NO_JOBS]) {
      const ids = headerItems(() => true, summary).map((item) => item.commandId);
      expect(ids).not.toContain("bookmarks.show");
      expect(ids).not.toContain("jobs.toggle");
    }
  });

  it("shows the jobs button first while jobs run, wait or failed (owner decision 2026-12-21)", () => {
    const items = headerItems((id) => id !== "jobs.toggle", { ...NO_JOBS, active: 1, queued: 1 });
    expect(items.map((item) => item.commandId)).toEqual(["jobs.toggle", "file.upload", "settings.open"]);
    expect(items[0]).toMatchObject({ labelKey: "app.jobs", enabled: false });
  });

  it("counts what runs, is queued or waits in one badge and failed jobs in a danger badge", () => {
    const item = jobsHeaderItem({ active: 3, queued: 1, waiting: 2, failed: 1, percent: 40 }, true);
    expect(item?.badges).toEqual([
      { count: 5, tone: "default" },
      { count: 1, tone: "danger" },
    ]);
    expect(item?.nameParts).toEqual([
      { labelKey: "jobs.running", count: 2 },
      { labelKey: "jobs.queued", count: 1 },
      { labelKey: "jobs.waiting", count: 2 },
      { labelKey: "jobs.failed", count: 1 },
    ]);
  });

  it("shows only the danger badge when only failed jobs are left, and nothing for no jobs", () => {
    const item = jobsHeaderItem({ ...NO_JOBS, failed: 2 }, true);
    expect(item?.badges).toEqual([{ count: 2, tone: "danger" }]);
    expect(item?.nameParts).toEqual([{ labelKey: "jobs.failed", count: 2 }]);
    expect(jobsHeaderItem(NO_JOBS, true)).toBeUndefined();
  });

  it("shows a draft waiting to be pasted alone in the default badge", () => {
    const item = jobsHeaderItem({ ...NO_JOBS, waiting: 1 }, true);
    expect(item?.badges).toEqual([{ count: 1, tone: "default" }]);
    expect(item?.nameParts).toEqual([{ labelKey: "jobs.waiting", count: 1 }]);
  });

  it("lists the function keys in order with their enablement", () => {
    const items = functionKeyItems((id) => id === "entry.copy");
    expect(items.map((item) => item.commandId)).toEqual(FUNCTION_KEY_ENTRIES.map((entry) => entry.commandId));
    expect(items.filter((item) => item.enabled).map((item) => item.commandId)).toEqual(["entry.copy"]);
  });

  it("has no duplicates", () => {
    for (const entries of [HEADER_ENTRIES, FUNCTION_KEY_ENTRIES]) {
      expect(new Set(entries.map((entry) => entry.commandId)).size).toBe(entries.length);
    }
  });
});
