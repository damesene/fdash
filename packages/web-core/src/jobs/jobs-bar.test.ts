import type { JobDto, JobLabelDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { ENABLED_MODULES } from "../modules/registry.ts";
import { jobsSummary } from "./job-cards.ts";
import { jobsBarAllItem, jobsBarItems } from "./jobs-bar.ts";

const source = { rootId: "w", segments: ["a.txt"] };

/** The expected tiles with the lead an enabled module's job action gives where the core gives none. */
function withModuleLeads<T extends { readonly jobId: string; readonly leadCommandId: string | undefined }>(
  jobs: readonly JobDto[],
  tiles: readonly T[],
): T[] {
  return tiles.map((tile) => {
    const job = jobs.find((known) => known.id === tile.jobId);
    const lead = ENABLED_MODULES.jobActions.find(
      (action) => job !== undefined && action.lead?.applies?.(job),
    );
    return tile.leadCommandId === undefined && lead !== undefined
      ? { ...tile, leadCommandId: lead.commandId }
      : tile;
  });
}

function job(id: string, status: JobDto["status"], createdAt: number, extra: Partial<JobDto> = {}): JobDto {
  return {
    id,
    kind: "plan",
    status,
    label: { kind: "text", text: `Job ${id}` },
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    createdAt,
    attempt: 1,
    ...extra,
  };
}

const copyLabel: JobLabelDto = { kind: "copy", items: { names: ["a.txt"], count: 1 } };
const unpackLabel: JobLabelDto = { kind: "plugin", pluginId: "archive-zip", title: "Unpack backup.zip" };

const draft = (id: string, createdAt: number) =>
  job(id, "draft", createdAt, {
    label: copyLabel,
    draft: { kind: "transfer", mode: "copy", sources: [source] },
  });

describe("jobsBarItems", () => {
  it("lists what is not finished, newest first, and leaves finished jobs out unless they linger", () => {
    const jobs = [
      job("old", "running", 1),
      job("done", "succeeded", 9),
      job("gone", "cancelled", 8),
      draft("d", 5),
      job("q", "queued", 3),
      job("f", "failed", 4),
    ];
    expect(jobsBarItems(jobs).map((item) => item.jobId)).toEqual(["d", "f", "q", "old"]);
    expect(jobsBarItems([job("done", "succeeded", 1)])).toEqual([]);
    expect(jobsBarItems(jobs, new Set(["done", "gone"])).map((item) => item.jobId)).toEqual([
      "done",
      "gone",
      "d",
      "f",
      "q",
      "old",
    ]);
  });

  it("shows a plugin's waiting job like a clipboard draft, with the core's label", () => {
    const unpack = job("u", "draft", 9, {
      label: unpackLabel,
      draft: {
        kind: "planTemplate",
        pluginId: "archive-zip",
        pluginVersion: "1.1.0",
        operations: [{ operationId: "unpack", inputs: [source], declaredOutputs: [["backup"]] }],
        conflictPolicy: "skip",
      },
    });
    const [item, other] = jobsBarItems([draft("d", 5), unpack]);
    expect(item).toEqual({
      jobId: "u",
      kind: "notStarted",
      label: unpackLabel,
      createdAt: 9,
      leadCommandId: "job.start",
      endCommandId: "job.discard",
      detailsCommandId: "job.showDetails",
    });
    expect(other).toMatchObject({ jobId: "d", label: copyLabel });
    expect(jobsSummary([draft("d", 5), unpack]).waiting).toBe(2);
  });

  it("gives each kind its glyph commands", () => {
    const question = {
      questionId: "q1",
      kind: "conflict" as const,
      source,
      target: { rootId: "w", segments: ["b.txt"] },
    };
    const jobs = [
      draft("d", 7),
      job("q", "queued", 6),
      job("r", "running", 5),
      job("c", "cancelling", 4),
      job("w", "waitingInput", 3, { question }),
      job("i", "interrupted", 2),
      job("f", "failed", 1),
      job("t", "failed", 0, { kind: "pluginTask" }),
    ];
    const shape = jobsBarItems(jobs).map(
      ({ jobId, kind, leadCommandId, endCommandId, detailsCommandId }) => ({
        jobId,
        kind,
        leadCommandId,
        endCommandId,
        detailsCommandId,
      }),
    );
    // Where the core puts no glyph at a tile's start, a module's job action may (Retry).
    expect(shape).toEqual(
      withModuleLeads(jobs, [
        {
          jobId: "d",
          kind: "notStarted",
          leadCommandId: "job.start",
          endCommandId: "job.discard",
          detailsCommandId: "job.showDetails",
        },
        {
          jobId: "q",
          kind: "queued",
          leadCommandId: undefined,
          endCommandId: "job.cancel",
          detailsCommandId: "job.showDetails",
        },
        {
          jobId: "r",
          kind: "running",
          leadCommandId: undefined,
          endCommandId: "job.cancel",
          detailsCommandId: "job.showDetails",
        },
        {
          jobId: "c",
          kind: "running",
          leadCommandId: undefined,
          endCommandId: undefined,
          detailsCommandId: "job.showDetails",
        },
        {
          jobId: "w",
          kind: "asking",
          leadCommandId: "job.answer",
          endCommandId: "job.cancel",
          detailsCommandId: "job.showDetails",
        },
        {
          jobId: "i",
          kind: "failed",
          leadCommandId: undefined,
          endCommandId: "job.remove",
          detailsCommandId: "job.showDetails",
        },
        {
          jobId: "f",
          kind: "failed",
          leadCommandId: undefined,
          endCommandId: "job.remove",
          detailsCommandId: "job.showDetails",
        },
        {
          jobId: "t",
          kind: "failed",
          leadCommandId: undefined,
          endCommandId: "job.remove",
          detailsCommandId: "job.showDetails",
        },
      ]),
    );
  });

  it("drops a failed job once it was retried: its retry has a chip of its own", () => {
    const jobs = [job("f", "failed", 1, { retriedAs: "r" }), job("r", "running", 2)];
    expect(jobsBarItems(jobs).map((item) => item.jobId)).toEqual(["r"]);
    expect(jobsSummary(jobs).failed).toBe(0);
  });

  it("carries a running job's progress and each job's label", () => {
    const running = job("r", "running", 2, {
      progress: { phase: "working", bytesDone: 25, bytesTotal: 100, itemsDone: 0 },
    });
    const [first, second] = jobsBarItems([running, draft("d", 1)]);
    expect(first?.fraction).toBe(0.25);
    expect(first?.label).toEqual({ kind: "text", text: "Job r" });
    expect(second?.label).toEqual(copyLabel);
    expect(jobsBarItems([job("u", "running", 1)])[0]?.fraction).toBeUndefined();
  });
});

describe("jobsBarAllItem", () => {
  it("counts what is pending and what failed apart, and names them", () => {
    const jobs = [job("r", "running", 1), job("q", "queued", 2), draft("d", 3), job("f", "failed", 4)];
    expect(jobsBarAllItem(jobsSummary(jobs), true)).toEqual({
      commandId: "jobs.toggle",
      labelKey: "jobs.all",
      enabled: true,
      badges: [
        { count: 3, tone: "default" },
        { count: 1, tone: "danger" },
      ],
      nameParts: [
        { labelKey: "jobs.running", count: 1 },
        { labelKey: "jobs.queued", count: 1 },
        { labelKey: "jobs.waiting", count: 1 },
        { labelKey: "jobs.failed", count: 1 },
      ],
    });
  });

  it("shows only the danger count when only failed jobs are left, and a draft alone in the default one", () => {
    const failedOnly = jobsBarAllItem(jobsSummary([job("f", "failed", 1)]), true);
    expect(failedOnly.badges).toEqual([{ count: 1, tone: "danger" }]);
    expect(failedOnly.nameParts).toEqual([{ labelKey: "jobs.failed", count: 1 }]);
    const draftOnly = jobsBarAllItem(jobsSummary([draft("d", 1)]), false);
    expect(draftOnly).toMatchObject({ enabled: false, badges: [{ count: 1, tone: "default" }] });
  });
});
