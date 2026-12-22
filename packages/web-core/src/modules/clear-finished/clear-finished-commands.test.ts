import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { BrowseContext } from "../../commands/browse-context.ts";
import { CommandRegistry } from "../../commands/command-registry.ts";
import { clearFinishedCommands } from "./clear-finished-commands.ts";

function job(id: string, status: JobDto["status"]): JobDto {
  return {
    id,
    kind: "plan",
    status,
    label: { kind: "text", text: `Job ${id}` },
    progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
    createdAt: 1,
    attempt: 1,
  };
}

function setup(jobs: readonly JobDto[]) {
  const calls: string[] = [];
  const registry = new CommandRegistry<BrowseContext>();
  for (const command of clearFinishedCommands({ jobs: () => jobs, clear: () => void calls.push("clear") }))
    registry.register(command);
  return { registry, calls };
}

describe("Clear finished", () => {
  // The command reads the jobs from its controls, not from the context.
  const context = {} as BrowseContext;

  it("is enabled only while a done or cancelled job is listed", async () => {
    const pendingOnly = setup([
      job("f", "failed"),
      job("i", "interrupted"),
      job("r", "running"),
      job("d", "draft"),
    ]);
    expect(pendingOnly.registry.isEnabled("jobs.clearFinished", context)).toBe(false);
    for (const status of ["succeeded", "cancelled"] as const) {
      const { registry, calls } = setup([job("f", "failed"), job("s", status)]);
      expect(registry.isEnabled("jobs.clearFinished", context)).toBe(true);
      await registry.execute("jobs.clearFinished", context);
      expect(calls).toEqual(["clear"]);
    }
  });
});
