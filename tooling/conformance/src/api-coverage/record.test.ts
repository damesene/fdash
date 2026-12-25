import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PARENT = join(import.meta.dirname, "../../../../.test-tmp");
let folder = "";

beforeEach(async () => {
  await mkdir(PARENT, { recursive: true });
  folder = await mkdtemp(join(PARENT, "record-"));
  vi.stubEnv("FDASH_CONFORMANCE_RECORD", folder);
  vi.resetModules();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true, force: true });
});

const noted = async () => {
  const files = await readdir(folder);
  const texts = await Promise.all(files.map((file) => readFile(join(folder, file), "utf8")));
  return texts.join("").split("\n").filter(Boolean);
};

describe("what a complete run notes", () => {
  it("is the route of each request that succeeded, once", async () => {
    const { answered } = await import("./record.ts");
    answered("GET", "/jobs?status=running", 200);
    answered("GET", "/jobs", 200);
    answered("GET", "/jobs/abc", 404);
    answered("POST", "/plans/rename", 400);
    answered("DELETE", "/jobs/abc", 204);
    expect(await noted()).toEqual(["route listJobs", "route discardJob"]);
  });

  it("is what the plugins say on the output of the core, however it is cut", async () => {
    const { pluginCalls } = await import("./record.ts");
    const hear = pluginCalls();
    const said = "fdash-conformance import kv.get\nnoise\r\nfdash-conformance export commands.invoke\r\n";
    for (const letter of said) hear(letter);
    hear("fdash-conformance import kv.set");
    expect(await noted()).toEqual(["plugin import kv.get", "plugin export commands.invoke"]);
  });

  it("is nothing in a run of chosen cases", async () => {
    vi.stubEnv("FDASH_CONFORMANCE_RECORD", undefined);
    const { answered, awaited } = await import("./record.ts");
    answered("GET", "/jobs", 200);
    awaited("welcome");
    expect(await noted()).toEqual([]);
  });
});
