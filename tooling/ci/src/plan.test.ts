import { describe, expect, it } from "vitest";
import type { TreeFile } from "./content-hash.ts";
import { gatedJobs } from "./gated-jobs.ts";
import { isFull, makePlan, type Plan, planSummary, type RunEvent } from "./plan.ts";
import { type CacheEntry, parseEntries, provesPass, recordKey } from "./records.ts";

const DEV: RunEvent = { name: "push", ref: "refs/heads/dev" };
const IMAGES = { Linux: "ubuntu24-1", Windows: "win25-1" };
const TREE: readonly TreeFile[] = [
  "package.json",
  "docs/testing.md",
  "apps/web/src/main.tsx",
  "apps/desktop/src/main.ts",
  "packages/contracts/src/index.ts",
  "rust/Cargo.lock",
  "e2e/smoke.spec.ts",
  "tooling/conformance/src/cli.ts",
].map((path) => ({ path, content: "1" }));

const changed = (path: string) => [...TREE.filter((file) => file.path !== path), { path, content: "2" }];
const running = (plan: Plan) =>
  Object.entries(plan.jobs).flatMap(([id, entries]) => (entries.length > 0 ? [id] : []));
const never = () => Promise.resolve(false);

/** The records that a run of everything leaves. */
async function recordsOf(tree: readonly TreeFile[], images = IMAGES): Promise<ReadonlySet<string>> {
  const { jobs } = await makePlan(tree, images, DEV, never);
  const entries = Object.values(jobs).flat();
  return new Set(entries.map(({ pass, system }) => recordKey(pass, images[system])));
}

async function planAfter(tree: readonly TreeFile[], event = DEV, images = IMAGES): Promise<Plan> {
  const records = await recordsOf(TREE);
  return makePlan(tree, images, event, (key) => Promise.resolve(records.has(key)));
}

const EVERYTHING = gatedJobs.map(([id]) => id);

describe("the plan of a run", () => {
  it("runs everything where nothing passed before", async () => {
    const plan = await makePlan(TREE, IMAGES, DEV, never);
    expect(running(plan)).toEqual(EVERYTHING);
    expect(plan).toMatchObject({ full: false, core: { Linux: true, Windows: true }, passed: {} });
    const ids = Object.values(plan.jobs).flatMap((entries) => entries.map(({ id }) => id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("runs nothing of it when only documents changed", async () => {
    const plan = await planAfter(changed("docs/testing.md"));
    expect(running(plan)).toEqual([]);
    expect(plan.core).toEqual({ Linux: false, Windows: false });
    expect(Object.keys(plan.passed)).toHaveLength(gatedJobs.flatMap(([, { parts }]) => parts).length);
  });

  it.each([
    ["apps/web/src/main.tsx", ["startup", "e2e", "desktop", "docker"]],
    ["e2e/smoke.spec.ts", ["e2e", "desktop"]],
    ["tooling/conformance/src/cli.ts", ["conformance", "faults", "docker"]],
    ["apps/desktop/src/main.ts", ["rust", "rust-timing", "conformance", "desktop", "docker"]],
    ["rust/Cargo.lock", EVERYTHING],
    ["packages/contracts/src/index.ts", EVERYTHING],
    ["package.json", EVERYTHING],
    ["a-new-folder/file.ts", EVERYTHING],
  ])("after a change of %s runs %j", async (path, jobs) => {
    expect(running(await planAfter(changed(path)))).toEqual(jobs);
  });

  it("keeps the name of the built core when only the web changed", async () => {
    const [before, web, core] = await Promise.all(
      [TREE, changed("apps/web/src/main.tsx"), changed("rust/Cargo.lock")].map((tree) => planAfter(tree)),
    );
    expect(web?.coreContent).toBe(before?.coreContent);
    expect(core?.coreContent).not.toBe(before?.coreContent);
  });

  it("runs again only the parts of a system whose image is new", async () => {
    const plan = await planAfter(TREE, DEV, { ...IMAGES, Windows: "win25-2" });
    const systems = Object.values(plan.jobs).flatMap((entries) => entries.map(({ system }) => system));
    expect(new Set(systems)).toEqual(new Set(["Windows"]));
    expect(plan.core).toEqual({ Linux: false, Windows: true });
  });

  it("runs only the part that did not pass", async () => {
    const records = await recordsOf(TREE);
    const plan = await makePlan(TREE, IMAGES, DEV, (key) =>
      Promise.resolve(records.has(key) && !key.startsWith("passed-e2e-android-chromium-2-")),
    );
    expect(running(plan)).toEqual(["e2e"]);
    expect(plan.jobs.e2e).toMatchObject([
      { project: "android-chromium", shard: "2/3", runner: "ubuntu-latest" },
    ]);
    expect(planSummary(plan)).toContain("| e2e (android-chromium 2/3) | runs |");
  });

  it.each([
    { name: "push", ref: "refs/heads/main" },
    { name: "workflow_dispatch", ref: "refs/heads/dev" },
  ])("runs everything on $ref after $name, and asks for no record", async (event) => {
    const asked: string[] = [];
    const plan = await makePlan(TREE, IMAGES, event, (key) => {
      asked.push(key);
      return Promise.resolve(true);
    });
    expect(asked).toEqual([]);
    expect(plan.full).toBe(true);
    expect(running(plan)).toEqual(EVERYTHING);
  });

  it("does not take a pull request or a branch named like main for main", () => {
    expect(isFull({ name: "pull_request", ref: "refs/pull/1/merge" })).toBe(false);
    expect(isFull({ name: "push", ref: "refs/heads/ci/main" })).toBe(false);
  });
});

describe("a record", () => {
  const key = "passed-e2e-1-abc-ubuntu24-1";
  const by = (ref: string, name = key): CacheEntry => ({ key: name, ref });

  it("counts from a branch of the repository", () => {
    expect(provesPass([by("refs/heads/dev")], key)).toBe(true);
    expect(provesPass([by("refs/heads/ci/trial")], key)).toBe(true);
  });

  it("counts neither from a pull request nor under a longer name", () => {
    expect(provesPass([], key)).toBe(false);
    expect(provesPass([by("refs/pull/7/merge"), by("refs/tags/v1.0.0")], key)).toBe(false);
    expect(provesPass([by("refs/heads/dev", `${key}0`)], key)).toBe(false);
  });

  it("is read from the answer of GitHub, and anything else is refused", () => {
    const answer = { total_count: 1, actions_caches: [{ id: 1, key, ref: "refs/heads/dev", version: "x" }] };
    expect(parseEntries(answer)).toEqual([by("refs/heads/dev")]);
    for (const wrong of [
      null,
      {},
      { actions_caches: {} },
      { actions_caches: [{ key }] },
      { actions_caches: [1] },
    ])
      expect(() => parseEntries(wrong)).toThrow();
  });
});
