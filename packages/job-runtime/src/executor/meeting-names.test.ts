import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import type { ConflictResolution, Operation } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { runPlan } from "../test-support/execute-plan.ts";

/** Steps of one group whose targets turn out to be one name: the later one sees the earlier one. */
const answer = (resolution: ConflictResolution) => ({ questionId: "q", resolution, applyToAll: false });

function setup() {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/a%3Ab", "first", 500)
    .seedFile("/a?b", "second", 500)
    .seedFile("/d%3Ar/x.txt", "x", 500)
    .seedFile("/d?r/y.txt", "y", 500)
    .seedFile("/one/new.txt", "one", 500)
    .seedFile("/two/new.txt", "two", 500);
  const usb = new InMemoryVfs({
    rootId: "usb" as never,
    clock,
    capabilities: {
      nameRules: { charset: "windows", requiresUtf8: true, maxLength: 255 },
      caseSensitive: false,
    },
  }).seedDir("/in");
  const again = new InMemoryVfs({ rootId: "again" as never, clock, mountOf: { vfs: usb, path: "/in" } });
  return { clock, media, usb, roots: new InMemoryRootRegistry([media, usb, again]) };
}

const copy = (from: string, to: string): Operation => ({ type: "copy", from: p(from), to: p(to) });
const MEETING = [copy("/media/a%3Ab", "/usb/a%3Ab"), copy("/media/a?b", "/usb/a?b")];

describe("names that meet at the target", () => {
  for (const [resolution, expected] of [
    ["overwrite", { a_b: "second" }],
    ["skip", { a_b: "first" }],
    ["rename", { a_b: "first", "a_b (2)": "second" }],
  ] as const) {
    for (const asked of [false, true]) {
      it(`applies '${resolution}'${asked ? " as answered" : ""} to two names replaced by the same one`, async () => {
        const env = setup();
        const run = await runPlan(env, MEETING, {
          policy: asked ? "ask" : resolution,
          answers: [answer("rename"), answer("rename"), ...(asked ? [answer(resolution)] : [])],
        });
        expect(run.outcome).toMatchObject({ status: "succeeded" });
        const listed = await env.usb.list(p("/usb"));
        const files = listed.ok ? listed.value.entries.filter((entry) => entry.kind === "file") : [];
        expect(Object.fromEntries(files.map(({ name }) => [name, env.usb.readText(`/${name}`)]))).toEqual(
          expected,
        );
      });
    }
  }

  it("merges two folders whose names are replaced by the same one", async () => {
    const env = setup();
    const run = await runPlan(env, [copy("/media/d%3Ar", "/usb/d%3Ar"), copy("/media/d?r", "/usb/d?r")], {
      answers: [answer("rename"), answer("rename")],
    });
    expect(run.outcome.status).toBe("succeeded");
    expect(env.usb.readText("/d_r/x.txt")).toBe("x");
    expect(env.usb.readText("/d_r/y.txt")).toBe("y");
  });

  it("sees the earlier file through another path of the same folder", async () => {
    const env = setup();
    const run = await runPlan(
      env,
      [copy("/media/one/new.txt", "/usb/in/new.txt"), copy("/media/two/new.txt", "/again/new.txt")],
      { policy: "rename" },
    );
    expect(run.outcome.status).toBe("succeeded");
    expect(env.usb.readText("/in/new.txt")).toBe("one");
    expect(env.usb.readText("/in/new (2).txt")).toBe("two");
  });
});
