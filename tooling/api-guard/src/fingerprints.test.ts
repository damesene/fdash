import { describe, expect, it } from "vitest";
import { problemsOf } from "./judge.ts";
import { readApis, readFingerprints } from "./stored-fingerprints.ts";

/** What others depend on is what the committed fingerprints say (docs/testing.md "Fingerprints of the APIs"). */
describe("the APIs", async () => {
  const apis = await readApis();

  it.each(Object.entries(apis))("%s: is as its fingerprint says", async (name, api) => {
    const problems = problemsOf(api, await readFingerprints(name));
    // The problems as the message: a comparison of texts would hide them in a diff.
    if (problems.length > 0) expect.fail(problems.join("\n\n"));
  });

  it("have every part in their shape", () => {
    const { http, plugin } = apis;
    expect(Object.keys(plugin?.shape.facts ?? {})).toEqual(
      expect.arrayContaining([
        "wit kv.get",
        "js PluginModule.create",
        "capability frame.kv",
        "page theme --fd-fg",
      ]),
    );
    expect(plugin?.shape.demands["wit lifecycle.hello"]).toBe("async func(hello)");
    expect(Object.keys(plugin?.shape.takes ?? {})).toEqual(
      expect.arrayContaining(["manifest", "page message", "page call kv.set"]),
    );
    // Each on its own, so that a new one is an addition.
    expect(Object.keys(plugin?.shape.gives ?? {})).toEqual(
      expect.arrayContaining(["message to a page init", "message to a page theme"]),
    );
    expect(http?.shape.facts["GET /jobs/:id"]).toBe("a question, answers JSON");
    expect(http?.shape.events["job.updated"]?.version).toBeGreaterThan(6);
    // A type is a name everywhere, not a copy in each route.
    expect(http?.shape.gives["GET /jobs/:id, answer"]).toEqual({ $ref: "#/types/Job" });
  });
});
