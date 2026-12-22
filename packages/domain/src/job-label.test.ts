import { describe, expect, it } from "vitest";
import { type EntryName, parseEntryName } from "./entry-name.ts";
import type { PlanId } from "./ids.ts";
import { draftLabel, labelItems, MAX_LABEL_NAMES, planLabel } from "./job-label.ts";
import { createPlan } from "./plan.ts";
import {
  buildCreateFolderPlan,
  buildCreateFoldersPlan,
  buildDeletePlan,
  buildRenamePlan,
  buildTransferPlan,
} from "./plan-builder.ts";
import { unwrap } from "./result.ts";
import { VfsPath } from "./vfs-path.ts";

const id = "p1" as PlanId;
const p = (text: string): VfsPath => unwrap(VfsPath.parseText(text));
const n = (text: string): EntryName => unwrap(parseEntryName(text));

describe("job labels", () => {
  it("name the first few items and count all of them", () => {
    expect(MAX_LABEL_NAMES).toBe(2);
    expect(labelItems([p("/m/a"), p("/m/b"), p("/m/c")])).toEqual({ names: ["a", "b"], count: 3 });
    // A root has no name; it still counts.
    expect(labelItems([p("/m"), p("/m/b")])).toEqual({ names: ["b"], count: 2 });
  });

  it("label a clipboard draft by what it holds, a cut as a move, without a target", () => {
    expect(draftLabel("copy", [p("/m/a.txt")])).toEqual({
      kind: "copy",
      items: { names: ["a.txt"], count: 1 },
    });
    expect(draftLabel("cut", [p("/m/Movies")])).toEqual({
      kind: "move",
      items: { names: ["Movies"], count: 1 },
    });
  });

  it("label a copy or move with its items and the target folder", () => {
    const one = unwrap(
      buildTransferPlan({
        id,
        kind: "copy",
        sources: [p("/work/a.txt")],
        targetDir: p("/work/dst"),
        conflictPolicy: "ask",
      }),
    );
    expect(planLabel(one)).toEqual({
      kind: "copy",
      items: { names: ["a.txt"], count: 1 },
      target: p("/work/dst"),
    });
    const many = unwrap(
      buildTransferPlan({
        id,
        kind: "move",
        sources: [p("/work/a"), p("/work/b"), p("/work/c")],
        targetDir: p("/backup"),
        conflictPolicy: "ask",
      }),
    );
    expect(planLabel(many)).toEqual({
      kind: "move",
      items: { names: ["a", "b"], count: 3 },
      target: p("/backup"),
    });
  });

  it("label a delete, a rename and new folders", () => {
    expect(planLabel(unwrap(buildDeletePlan({ id, paths: [p("/m/a.txt")] })))).toEqual({
      kind: "delete",
      items: { names: ["a.txt"], count: 1 },
    });
    expect(planLabel(unwrap(buildRenamePlan({ id, path: p("/m/a.txt"), newName: n("b.txt") })))).toEqual({
      kind: "rename",
      items: { names: ["a.txt"], count: 1 },
      newName: "b.txt",
    });
    expect(planLabel(buildCreateFolderPlan({ id, parent: p("/m/x"), name: n("new") }))).toEqual({
      kind: "newFolder",
      items: { names: ["new"], count: 1 },
      target: p("/m/x"),
    });
    const tree = unwrap(
      buildCreateFoldersPlan({ id, parent: p("/m/x"), folders: [[n("a"), n("b")], [n("c")]] }),
    );
    expect(planLabel(tree)).toEqual({
      kind: "newFolder",
      items: { names: ["a", "c"], count: 3 },
      target: p("/m/x"),
    });
  });

  it("label a plugin's plan with its title, a plan of mixed operations with its title as text", () => {
    const plugin = createPlan({
      id,
      title: "Unpack the archive",
      origin: { kind: "plugin", pluginId: "archive-zip" },
      operations: [{ type: "mkdir", path: p("/m/x") }],
      conflictPolicy: "ask",
    });
    expect(planLabel(plugin)).toEqual({
      kind: "plugin",
      pluginId: "archive-zip",
      title: "Unpack the archive",
    });
    const mixed = createPlan({
      id,
      title: "Tidy up",
      origin: { kind: "core" },
      operations: [
        { type: "mkdir", path: p("/m/x") },
        { type: "delete", path: p("/m/y") },
      ],
      conflictPolicy: "ask",
    });
    expect(planLabel(mixed)).toEqual({ kind: "text", text: "Tidy up" });
  });
});
