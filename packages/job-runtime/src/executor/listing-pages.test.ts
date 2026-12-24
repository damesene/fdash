import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import { ok } from "@fdash-app/domain";
import { describe, expect, it, vi } from "vitest";
import { failureOf, runPlan } from "../test-support/execute-plan.ts";

function setup() {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock, pageSize: 2 });
  for (let index = 0; index < 5; index += 1) media.seedFile(`/docs/f${index}`, `${index}`);
  return { clock, media, roots: new InMemoryRootRegistry([media]) };
}

describe("a plan over a provider that lists in pages", () => {
  it("copies and deletes every entry of a folder", async () => {
    const env = setup();
    const run = await runPlan(env, [
      { type: "copy", from: p("/media/docs"), to: p("/media/copy") },
      { type: "delete", path: p("/media/docs") },
    ]);
    expect(failureOf(run)).toBeUndefined();
    expect(env.media.readText("/copy/f4")).toBe("4");
    expect(env.media.exists("/docs")).toBe(false);
  });

  it("fails when a cursor repeats, before anything is written", async () => {
    const env = setup();
    let calls = 0;
    vi.spyOn(env.media, "list").mockImplementation(async () => {
      calls += 1;
      // The listing ends at last, so a loop fails the test instead of hanging it.
      return ok(
        calls > 5 ? { entries: [], complete: true } : { entries: [], complete: false, cursor: "again" },
      );
    });
    const run = await runPlan(env, [{ type: "copy", from: p("/media/docs"), to: p("/media/copy") }]);
    expect(failureOf(run)).toBe("PLUGIN_ERROR");
    expect(run.intended).toEqual([]);
    expect(env.media.exists("/copy")).toBe(false);
  });
});
