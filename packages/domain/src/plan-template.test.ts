import { describe, expect, it } from "vitest";
import type { EntryName } from "./entry-name.ts";
import type { JobId, PlanId, UserId } from "./ids.ts";
import { consumeDraft } from "./job-factory.ts";
import { createTemplateDraftJob, MAX_TEMPLATE_OPERATIONS, materializeTemplate } from "./plan-template.ts";
import { unwrap } from "./result.ts";
import { VfsPath } from "./vfs-path.ts";

const p = (text: string): VfsPath => unwrap(VfsPath.parseText(text));
const name = (text: string) => text as EntryName;
const unpack = {
  operationId: "unpack",
  input: null,
  inputs: [p("/media/in/backup.zip")],
  declaredOutputs: [[name("backup")]],
};
const input = {
  id: "j1" as JobId,
  ownerId: "owner" as UserId,
  pluginId: "archive-zip",
  pluginVersion: "1.1.0",
  title: "Unpack backup.zip",
  operations: [unpack],
  conflictPolicy: "skip" as const,
  now: 5,
};

describe("plan templates", () => {
  it("wait as a draft job labelled as the plugin's, with their title and the command", () => {
    const job = unwrap(createTemplateDraftJob({ ...input, commandId: "archive-zip.unpack" }));
    expect(job).toMatchObject({
      status: "draft",
      kind: "plan",
      label: {
        kind: "plugin",
        pluginId: "archive-zip",
        commandId: "archive-zip.unpack",
        title: "Unpack backup.zip",
      },
      createdAt: 5,
    });
    expect(job.draft).toMatchObject({
      kind: "planTemplate",
      pluginId: "archive-zip",
      conflictPolicy: "skip",
    });
  });

  it("refuse no operations, too many and an empty title", () => {
    expect(createTemplateDraftJob({ ...input, operations: [] }).ok).toBe(false);
    const many = Array.from({ length: MAX_TEMPLATE_OPERATIONS + 1 }, () => unpack);
    expect(createTemplateDraftJob({ ...input, operations: many }).ok).toBe(false);
    expect(createTemplateDraftJob({ ...input, title: " " }).ok).toBe(false);
  });

  it("become a plugin plan with the outputs below the folder chosen at Start", () => {
    const job = unwrap(createTemplateDraftJob(input));
    if (job.draft?.kind !== "planTemplate") throw new Error("not a template");
    const here = materializeTemplate(
      { ...job.draft, operations: [{ ...unpack, declaredOutputs: [[]] }] },
      "j1" as PlanId,
      p("/media/out"),
    );
    expect(here.operations[0]).toMatchObject({ declaredOutputs: [p("/media/out")] });
    const plan = materializeTemplate(job.draft, "j1" as PlanId, p("/media/out"));
    expect(plan).toMatchObject({
      id: "j1",
      title: "Unpack backup.zip",
      origin: { kind: "plugin", pluginId: "archive-zip" },
      conflictPolicy: "skip",
      requiresConfirmation: true,
    });
    expect(plan.operations).toEqual([
      {
        type: "pluginOperation",
        pluginId: "archive-zip",
        operationId: "unpack",
        input: null,
        inputs: [p("/media/in/backup.zip")],
        declaredOutputs: [p("/media/out/backup")],
      },
    ]);
    // Used up by its first start, like a cut draft.
    const queued = unwrap(consumeDraft(job, plan, 9));
    expect(queued).toMatchObject({
      id: "j1",
      status: "queued",
      plan,
      label: { kind: "plugin", pluginId: "archive-zip", title: "Unpack backup.zip" },
    });
    expect(consumeDraft(queued, plan, 10).ok).toBe(false);
  });
});
