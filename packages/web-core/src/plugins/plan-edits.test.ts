import type { PlanDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { editedBytes, editOf, linkedEdits } from "./plan-edits.ts";

const path = { rootId: "media", segments: ["a.mp3"] };
const edit = (hardLinks: number | undefined) => ({
  type: "writeFile" as const,
  ...{ path, size: 110, sha256: "0".repeat(64) },
  edit: {
    ...{ oldSize: 100, newBytes: 20, bytesToWrite: 110, takesFrom: [], changes: [], keepsTime: false },
    ...(hardLinks === undefined ? {} : { hardLinks }),
  },
});
const plan: PlanDto = {
  ...{ id: "p", title: "Tags", origin: { kind: "core" }, conflictPolicy: "skip", requiresConfirmation: true },
  operations: [
    { type: "delete", path },
    edit(1),
    edit(2),
    edit(undefined),
    { type: "writeFile", path, size: 7, sha256: "0".repeat(64) },
  ],
};

describe("the edits of a plan", () => {
  it("are the writes that say what they change", () => {
    expect(plan.operations.map((operation) => editOf(operation)?.oldSize)).toEqual([
      ...[undefined, 100, 100, 100],
      undefined,
    ]);
  });

  it("of files with other names are told apart", () => {
    expect(linkedEdits(plan)).toEqual([2]);
  });

  it("count what they write, without those that do not run", () => {
    expect(editedBytes(plan, new Set())).toBe(330);
    expect(editedBytes(plan, new Set([0, 2]))).toBe(220);
  });
});
