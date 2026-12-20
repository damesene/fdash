import { describe, expect, it } from "vitest";
import { parseEntryName } from "./entry-name.ts";
import type { PlanId } from "./ids.ts";
import type { Operation } from "./operation.ts";
import { createPlan, type PlanOrigin } from "./plan.ts";
import { type PlanIssue, type PlanValidationContext, validatePlan } from "./plan-validator.ts";
import { unwrap } from "./result.ts";
import type { RootCapabilities } from "./root.ts";
import { type RootKey, VfsPath } from "./vfs-path.ts";

const caps = (writable: boolean, caseSensitive = true): RootCapabilities => ({
  writable,
  caseSensitive,
  supportsSymlinks: true,
  supportsPosixPermissions: true,
});
const context: PlanValidationContext = {
  roots: new Map([
    ["media" as RootKey, caps(true)],
    ["backup" as RootKey, caps(false)],
    ["mac" as RootKey, caps(true, false)],
    ["media:/a.zip//acme-zip.zip" as RootKey, caps(false)],
  ]),
  maxWriteFileBytes: 4,
  pluginOutputKind: (pluginId, operationId) =>
    pluginId !== "acme-zip"
      ? undefined
      : operationId === "pack"
        ? "file"
        : operationId === "unpack"
          ? "directory"
          : undefined,
};
const p = (text: string): VfsPath => unwrap(VfsPath.parseText(text));
const plan = (operations: Operation[], origin: PlanOrigin = { kind: "core" }) =>
  createPlan({ id: "p" as PlanId, title: "t", origin, operations, conflictPolicy: "ask" });

function issues(operations: Operation[]): PlanIssue[] {
  const result = validatePlan(plan(operations), context);
  if (result.ok) {
    return [];
  }
  expect(result.error.code).toBe("VALIDATION_ERROR");
  return result.error.details?.issues as PlanIssue[];
}
const codes = (operations: Operation[]) => issues(operations).map((issue) => issue.code);

describe("validatePlan", () => {
  it("accepts a well-formed plan", () => {
    expect(
      codes([
        { type: "mkdir", path: p("media:/new") },
        { type: "copy", from: p("backup:/a"), to: p("media:/new/a") },
        { type: "writeFile", path: p("media:/new/a.nfo"), content: new Uint8Array(4) },
      ]),
    ).toEqual([]);
  });

  it("rejects an empty plan", () => {
    expect(codes([])).toEqual(["VALIDATION_ERROR"]);
  });

  it("rejects copying or moving a directory into itself (CYCLE)", () => {
    expect(codes([{ type: "copy", from: p("media:/a"), to: p("media:/a/b/a") }])).toEqual(["CYCLE"]);
    expect(codes([{ type: "move", from: p("media:/a"), to: p("media:/a") }])).toEqual(["CYCLE"]);
  });

  it("says so when the items are pasted into the folder they are in", () => {
    for (const type of ["copy", "move"] as const) {
      expect(issues([{ type, from: p("media:/docs/a.txt"), to: p("media:/docs/a.txt") }])).toEqual([
        { operationIndex: 0, code: "CYCLE", message: "'media:/docs/a.txt' is already in this folder" },
      ]);
    }
    expect(issues([{ type: "copy", from: p("mac:/Docs/A.txt"), to: p("mac:/docs/a.txt") }])).toMatchObject([
      { code: "CYCLE", message: "'mac:/Docs/A.txt' is already in this folder" },
    ]);
    expect(issues([{ type: "move", from: p("media:/a"), to: p("media:/a/b/a") }])).toMatchObject([
      { code: "CYCLE", message: "'media:/a' cannot be moved into itself" },
    ]);
  });

  it("allows siblings with a common prefix", () => {
    expect(codes([{ type: "copy", from: p("media:/a"), to: p("media:/ab") }])).toEqual([]);
  });

  it("rejects writes to read-only roots, including the source of a move", () => {
    expect(codes([{ type: "copy", from: p("media:/a"), to: p("backup:/a") }])).toEqual(["ROOT_READ_ONLY"]);
    expect(codes([{ type: "move", from: p("backup:/a"), to: p("media:/a") }])).toEqual(["ROOT_READ_ONLY"]);
    expect(codes([{ type: "delete", path: p("backup:/a") }])).toEqual(["ROOT_READ_ONLY"]);
  });

  it("rejects unknown roots", () => {
    expect(codes([{ type: "mkdir", path: p("nope:/a") }])).toEqual(["NOT_FOUND"]);
  });

  it("rejects two operations writing the same target (CONFLICT)", () => {
    const result = issues([
      { type: "copy", from: p("media:/x/a"), to: p("media:/t/a") },
      { type: "copy", from: p("media:/y/a"), to: p("media:/t/a") },
    ]);
    expect(result.map((issue) => [issue.operationIndex, issue.code])).toEqual([[1, "CONFLICT"]]);
    expect(result[0]?.message).toContain("Operation 0");
  });

  it("treats a rename target as a write target", () => {
    expect(
      codes([
        { type: "rename", path: p("media:/a"), newName: unwrap(parseEntryName("b")) },
        { type: "mkdir", path: p("media:/b") },
      ]),
    ).toEqual(["CONFLICT"]);
  });

  it("rejects using a path removed by an earlier operation, including descendants", () => {
    expect(
      codes([
        { type: "delete", path: p("media:/a") },
        { type: "copy", from: p("media:/a/b"), to: p("media:/c") },
      ]),
    ).toEqual(["VALIDATION_ERROR"]);
    expect(
      codes([
        { type: "move", from: p("media:/a"), to: p("media:/z") },
        { type: "delete", path: p("media:/a") },
      ]),
    ).toEqual(["VALIDATION_ERROR"]);
  });

  it("refuses to create, replace or remove a root itself", () => {
    expect(codes([{ type: "delete", path: p("media:/") }])).toEqual(["VALIDATION_ERROR"]);
    expect(codes([{ type: "copy", from: p("backup:/x"), to: p("media:/") }])).toEqual(["VALIDATION_ERROR"]);
  });

  it("enforces the writeFile size limit", () => {
    expect(codes([{ type: "writeFile", path: p("media:/a"), content: new Uint8Array(5) }])).toEqual([
      "VALIDATION_ERROR",
    ]);
  });

  it("reports every issue with its operation index", () => {
    const result = issues([
      { type: "mkdir", path: p("backup:/a") },
      { type: "copy", from: p("media:/a"), to: p("media:/a/x") },
    ]);
    expect(result.map((issue) => [issue.operationIndex, issue.code])).toEqual([
      [0, "ROOT_READ_ONLY"],
      [1, "CYCLE"],
    ]);
  });

  describe("on a case-insensitive root", () => {
    const name = (text: string) => unwrap(parseEntryName(text));
    const write = (path: string): Operation => ({ type: "mkdir", path: p(path) });

    it("reports two targets that differ only in case as a conflict", () => {
      expect(codes([write("mac:/A.txt"), write("mac:/a.txt")])).toEqual(["CONFLICT"]);
      expect(codes([write("media:/A.txt"), write("media:/a.txt")])).toEqual([]);
    });

    it("detects copying a folder into itself spelled in another case", () => {
      expect(codes([{ type: "copy", from: p("mac:/Photos"), to: p("mac:/photos/inner") }])).toEqual([
        "CYCLE",
      ]);
      expect(codes([{ type: "copy", from: p("media:/Photos"), to: p("media:/photos/inner") }])).toEqual([]);
    });

    it("treats a path removed in another case as removed", () => {
      expect(
        codes([
          { type: "delete", path: p("mac:/Old") },
          { type: "rename", path: p("mac:/old/file"), newName: name("new") },
        ]),
      ).toEqual(["VALIDATION_ERROR"]);
    });

    it("still allows a rename that only changes case", () => {
      expect(codes([{ type: "rename", path: p("mac:/readme"), newName: name("README") }])).toEqual([]);
    });
  });
});

describe("validatePlan with mounts and plugin operations", () => {
  const inZip = (inner: string) => p(`media:/a.zip//acme-zip.zip:${inner}`);
  const pluginOp = (operationId: string, inputs: string[], outputs: string[]): Operation => ({
    type: "pluginOperation",
    pluginId: "acme-zip",
    operationId,
    input: { level: 6 },
    inputs: inputs.map(p),
    declaredOutputs: outputs.map(p),
  });

  const pack = (inputs: string[], outputs: string[]) => pluginOp("pack", inputs, outputs);
  const unpack = (inputs: string[], outputs: string[]) => pluginOp("unpack", inputs, outputs);

  it("copies out of a mounted archive like from any root", () => {
    expect(codes([{ type: "copy", from: inZip("/dir"), to: p("media:/out") }])).toEqual([]);
  });

  it("never writes into a mounted root (read-only in v1)", () => {
    expect(codes([{ type: "copy", from: p("media:/x"), to: inZip("/x") }])).toContain("ROOT_READ_ONLY");
    expect(codes([{ type: "delete", path: inZip("/x") }])).toContain("ROOT_READ_ONLY");
  });

  it("rejects reading from an archive removed or replaced earlier in the plan", () => {
    const fromZip: Operation = { type: "copy", from: inZip("/x"), to: p("media:/out") };
    expect(codes([{ type: "delete", path: p("media:/a.zip") }, fromZip])).toContain("VALIDATION_ERROR");
    expect(codes([{ type: "copy", from: p("media:/b.zip"), to: p("media:/a.zip") }, fromZip])).toContain(
      "VALIDATION_ERROR",
    );
    expect(codes([fromZip, { type: "delete", path: p("media:/a.zip") }])).toEqual([]);
  });

  it("validates plugin outputs as targets", () => {
    expect(codes([pack(["media:/dir"], ["media:/dir.zip"])])).toEqual([]);
    expect(codes([pack(["media:/dir"], ["backup:/dir.zip"])])).toContain("ROOT_READ_ONLY");
    expect(codes([pack(["media:/dir"], [])])).toContain("VALIDATION_ERROR");
    expect(codes([pack(["media:/dir"], ["media:/dir/self.zip"])])).toContain("CYCLE");
    expect(
      codes([
        { type: "copy", from: p("media:/x"), to: p("media:/dir.zip") },
        pack(["media:/dir"], ["media:/dir.zip"]),
      ]),
    ).toContain("CONFLICT");
  });

  it("allows unpacking into a root or the folder holding the archive, also twice into one folder", () => {
    expect(codes([unpack(["media:/d/a.zip"], ["media:/"])])).toEqual([]);
    expect(codes([unpack(["media:/d/a.zip"], ["media:/d"])])).toEqual([]);
    expect(
      codes([unpack(["media:/a.zip"], ["media:/out"]), unpack(["media:/b.zip"], ["media:/out"])]),
    ).toEqual([]);
  });

  it("never lets a file output replace an input or the archive it is read from", () => {
    expect(codes([pack(["media:/d/a.zip//acme-zip.zip:/x"], ["media:/d/a.zip"])])).toContain("CYCLE");
    expect(codes([pack(["media:/a"], ["media:/"])])).toContain("VALIDATION_ERROR");
    expect(codes([pluginOp("nope", ["media:/a"], ["media:/b"])])).toContain("VALIDATION_ERROR");
  });

  it("rejects copying an item out of an archive onto that archive", () => {
    expect(
      codes([{ type: "copy", from: p("media:/x/a.zip//acme-zip.zip:/a.zip"), to: p("media:/x/a.zip") }]),
    ).toContain("CYCLE");
  });

  it("rejects plugin inputs removed earlier", () => {
    expect(
      codes([{ type: "delete", path: p("media:/dir") }, pack(["media:/dir/f"], ["media:/f.zip"])]),
    ).toContain("VALIDATION_ERROR");
  });
});
