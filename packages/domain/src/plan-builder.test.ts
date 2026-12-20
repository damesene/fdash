import { describe, expect, it } from "vitest";
import { parseEntryName } from "./entry-name.ts";
import type { PlanId } from "./ids.ts";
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

describe("buildTransferPlan", () => {
  it("maps every source to targetDir/<name> with the chosen operation", () => {
    const plan = unwrap(
      buildTransferPlan({
        id,
        kind: "move",
        sources: [p("/media/a.txt"), p("/media/dir")],
        targetDir: p("/backup/x"),
        conflictPolicy: "rename",
      }),
    );
    expect(plan.operations.map((op) => (op.type === "move" ? `${op.from}>${op.to}` : op.type))).toEqual([
      "/media/a.txt>/backup/x/a.txt",
      "/media/dir>/backup/x/dir",
    ]);
    expect(plan.conflictPolicy).toBe("rename");
    expect(plan.origin).toEqual({ kind: "core" });
    expect(plan.title).toBe("Move 2 items to /backup/x");
  });

  it("rejects an empty selection and a root as source", () => {
    expect(
      buildTransferPlan({ id, kind: "copy", sources: [], targetDir: p("/media"), conflictPolicy: "ask" }).ok,
    ).toBe(false);
    expect(
      buildTransferPlan({
        id,
        kind: "copy",
        sources: [p("/media")],
        targetDir: p("/backup"),
        conflictPolicy: "ask",
      }).ok,
    ).toBe(false);
  });
});

describe("other core plans", () => {
  it("builds a mkdir plan below the parent", () => {
    const plan = buildCreateFolderPlan({ id, parent: p("/media/a"), name: unwrap(parseEntryName("new")) });
    expect(plan.operations).toEqual([{ type: "mkdir", path: p("/media/a/new") }]);
    expect(plan.requiresConfirmation).toBe(false);
  });

  it("creates a folder tree parents first, each folder once, the ones between included", () => {
    const n = (text: string) => unwrap(parseEntryName(text));
    const plan = unwrap(
      buildCreateFoldersPlan({
        id,
        parent: p("/media/a"),
        folders: [[n("x"), n("y"), n("z")], [n("x")], [n("w")], [n("x"), n("v")]],
      }),
    );
    expect(plan.operations.map((operation) => operation.type === "mkdir" && operation.path)).toEqual([
      p("/media/a/x"),
      p("/media/a/w"),
      p("/media/a/x/y"),
      p("/media/a/x/v"),
      p("/media/a/x/y/z"),
    ]);
    expect(plan.title).toBe("Create 5 folders in /media/a");
    expect(unwrap(buildCreateFoldersPlan({ id, parent: p("/media/a"), folders: [[n("x")]] })).title).toBe(
      'Create folder "x"',
    );
    expect(buildCreateFoldersPlan({ id, parent: p("/media/a"), folders: [[]] }).ok).toBe(false);
  });

  it("refuses to rename a root or to the same name", () => {
    expect(buildRenamePlan({ id, path: p("/media"), newName: unwrap(parseEntryName("x")) }).ok).toBe(false);
    expect(buildRenamePlan({ id, path: p("/media/a"), newName: unwrap(parseEntryName("a")) }).ok).toBe(false);
    const ok = unwrap(buildRenamePlan({ id, path: p("/media/a"), newName: unwrap(parseEntryName("b")) }));
    expect(ok.operations).toEqual([{ type: "rename", path: p("/media/a"), newName: "b" }]);
  });

  it("delete plans always require confirmation", () => {
    const plan = unwrap(buildDeletePlan({ id, paths: [p("/media/a")] }));
    expect(plan.requiresConfirmation).toBe(true);
    expect(buildDeletePlan({ id, paths: [] }).ok).toBe(false);
  });
});
