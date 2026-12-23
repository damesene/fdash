import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { COMMAND_ICONS } from "../commands/command-icons.ts";
import { ENABLED_MODULES } from "../modules/registry.ts";
import { CORE_JOB_ACTIONS, JOB_ACTIONS, jobAction, jobActionLook, jobActionTextKey } from "./job-actions.ts";
import { JOB_CARD_COMMAND_IDS, JOB_ROW_EXTRA_COMMAND_IDS } from "./job-commands.ts";
import { JOB_TILE_END_COMMAND_IDS, JOB_TILE_LEAD_COMMAND_IDS, jobTile, waitingTile } from "./job-tiles.ts";

const STATUSES: readonly JobDto["status"][] = [
  "draft",
  "queued",
  "running",
  "cancelling",
  "waitingInput",
  "failed",
  "interrupted",
  "succeeded",
  "cancelled",
];

const QUESTION = {
  questionId: "q",
  kind: "conflict" as const,
  source: { rootId: "w", segments: ["a"] },
  target: { rootId: "w", segments: ["b"] },
};

function job(status: JobDto["status"], extra: Partial<JobDto> = {}): JobDto {
  return {
    id: `j-${status}`,
    kind: "plan",
    status,
    label: { kind: "text", text: status },
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    createdAt: 1,
    attempt: 1,
    ...extra,
  };
}

/** Every tile the core and the enabled modules can draw: each status, with and without a question. */
const TILES = [
  waitingTile({ jobId: "w", label: { kind: "text", text: "w" }, createdAt: 1 }),
  ...STATUSES.flatMap((status) => [jobTile(job(status)), jobTile(job(status, { question: QUESTION }))]),
];

const leads = [
  ...JOB_TILE_LEAD_COMMAND_IDS,
  ...ENABLED_MODULES.jobActions
    .filter((action) => action.lead !== undefined)
    .map((action) => action.commandId),
  ...TILES.flatMap((tile) => (tile.leadCommandId === undefined ? [] : [tile.leadCommandId])),
];
const glyphs = [
  ...leads,
  ...JOB_TILE_END_COMMAND_IDS,
  ...TILES.flatMap((tile) => (tile.endCommandId === undefined ? [] : [tile.endCommandId])),
];
const textButtons = [...JOB_ROW_EXTRA_COMMAND_IDS, ...JOB_CARD_COMMAND_IDS];

describe("job actions", () => {
  it.each([...new Set(glyphs)])("name the glyph %s on a tile", (commandId) => {
    expect(jobAction(commandId).labelKey).not.toBe("");
  });

  it.each([...new Set(leads)])("draw %s at a tile's start with its own icon and tone", (commandId) => {
    const { icon, tone } = jobActionLook(commandId);
    expect(COMMAND_ICONS).toContain(icon);
    expect(["primary", "accent", "danger"]).toContain(tone);
  });

  it.each([...new Set(textButtons)])("give the text button %s its text and name", (commandId) => {
    expect(jobActionTextKey(commandId)).not.toBe("");
    expect(jobAction(commandId).labelKey).not.toBe("");
  });

  it("declare each command once", () => {
    const ids = JOB_ACTIONS.map((action) => action.commandId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("put the modules' card actions before the core's on a card", () => {
    expect(JOB_CARD_COMMAND_IDS).toEqual([
      ...ENABLED_MODULES.jobActions
        .filter((action) => action.card === true)
        .map((action) => action.commandId),
      "job.showReport",
      "job.reviewPlan",
      "job.dismissCard",
    ]);
  });

  it("fail loudly instead of showing a raw id when a command has no presentation", () => {
    expect(() => jobAction("job.unknown")).toThrow("'job.unknown' has no presentation");
    expect(() => jobActionLook("job.remove")).toThrow("'job.remove' has no lead glyph");
    expect(() => jobActionTextKey("job.start", CORE_JOB_ACTIONS)).toThrow("'job.start' has no button text");
  });
});
