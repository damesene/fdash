import { describe, expect, it } from "vitest";
import type { PlanId } from "./ids.ts";
import { createPlan, excludeOperations } from "./plan.ts";
import { unwrap } from "./result.ts";
import { VfsPath } from "./vfs-path.ts";

const p = (text: string): VfsPath => unwrap(VfsPath.parseWire(text));
const base = { id: "p" as PlanId, title: "t", conflictPolicy: "ask" as const };

describe("createPlan", () => {
  it("requires confirmation for every plugin plan", () => {
    const plan = createPlan({
      ...base,
      origin: { kind: "plugin", pluginId: "x" },
      operations: [{ type: "mkdir", path: p("media:/a") }],
    });
    expect(plan.requiresConfirmation).toBe(true);
  });

  it("requires confirmation for core plans containing a delete, and only then", () => {
    const mkdir = createPlan({
      ...base,
      origin: { kind: "core" },
      operations: [{ type: "mkdir", path: p("media:/a") }],
    });
    const del = createPlan({
      ...base,
      origin: { kind: "core" },
      operations: [{ type: "delete", path: p("media:/a") }],
    });
    expect(mkdir.requiresConfirmation).toBe(false);
    expect(del.requiresConfirmation).toBe(true);
  });

  it("excluding the only delete drops the confirmation requirement", () => {
    const plan = createPlan({
      ...base,
      origin: { kind: "core" },
      operations: [
        { type: "delete", path: p("media:/a") },
        { type: "mkdir", path: p("media:/b") },
      ],
    });
    const trimmed = excludeOperations(plan, new Set([0]));
    expect(trimmed.operations).toHaveLength(1);
    expect(trimmed.requiresConfirmation).toBe(false);
  });
});
