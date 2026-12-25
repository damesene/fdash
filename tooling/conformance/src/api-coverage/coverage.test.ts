import { pluginRuntime, routes } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { apiParts, routeOf } from "./api-parts.ts";
import { coverageProblems, EXCEPTIONS } from "./uncovered.ts";

const parts = await apiParts();

describe("the parts of the API", () => {
  it("are every route, event, message of a client and function of the plugin interface", () => {
    expect(parts).toEqual(expect.arrayContaining(Object.keys(routes).map((name) => `route ${name}`)));
    expect(parts).toEqual(
      expect.arrayContaining([
        ...["event job.updated", "client message hello"],
        ...Object.keys(pluginRuntime.HOST_METHODS).map((name) => `plugin import ${name}`),
        ...Object.keys(pluginRuntime.GUEST_METHODS).map((name) => `plugin export ${name}`),
        // Local to the plugin's process, so no message has it.
        "plugin import bytes.read",
      ]),
    );
    expect(new Set(parts).size).toBe(parts.length);
  });

  it("say which route serves a request", () => {
    expect(routeOf("GET", "/jobs/abc")).toBe("getJob");
    expect(routeOf("GET", "/api/v1/jobs?owner=me")).toBe("listJobs");
    expect(routeOf("POST", "/jobs/drafts")).toBe("createDraft");
    expect(routeOf("POST", "/jobs/drafts/abc/start")).toBe("startDraft");
    expect(routeOf("GET", "/plugins/pages/1.0.0/assets/ui/index.html")).toBe("pluginAsset");
    expect(routeOf("GET", "/plugins/pages/kv/keys")).toBe("listPluginData");
    expect(routeOf("PATCH", "/jobs")).toBeUndefined();
    expect(routeOf("GET", "/nothing")).toBeUndefined();
  });

  it("each find their own route", () => {
    for (const [name, { method, path }] of Object.entries(routes)) {
      const address = path.replace("*", "a/b").replace(/:\w+/g, "x1");
      expect(routeOf(method, address), path).toBe(name);
    }
  });
});

describe("the coverage of a complete run", () => {
  const all = ["route a", "event b"];

  it("names what no case uses", () => {
    expect(coverageProblems(all, new Set(all), {})).toEqual([]);
    expect(coverageProblems(all, new Set(["event b"]), {})).toEqual([
      "route a: no case uses it with success",
    ]);
  });

  it("takes an exception only while it is one", () => {
    const reason = { "route a": "nothing calls it" };
    expect(coverageProblems(all, new Set(["event b"]), reason)).toEqual([]);
    expect(coverageProblems(all, new Set(all), reason)).toEqual([
      "route a: a case uses it, so it is no exception any more",
    ]);
    expect(coverageProblems(["event b"], new Set(all), { "route c": "gone" })).toEqual([
      "route c: is an exception but no part of the API",
    ]);
  });

  it("has exceptions with a reason, for parts that exist", () => {
    for (const [part, reason] of Object.entries(EXCEPTIONS)) {
      expect(parts).toContain(part);
      expect(reason.length, part).toBeGreaterThan(30);
    }
  });
});
