import { describe, expect, it } from "vitest";
import { type CurrentApi, type Fingerprint, problemsOf, type StoredFingerprint } from "./judge.ts";
import { type ApiShape, shapeOf } from "./shape.ts";
import { renotedOf, updateOf } from "./update.ts";
import { lineOf, raised } from "./versions.ts";

const text = { type: "string" };
const request = (required: readonly string[], ...fields: readonly string[]) => ({
  type: "object",
  properties: Object.fromEntries(fields.map((field) => [field, text])),
  required,
});
const SHAPE = shapeOf({
  facts: { "wit kv.get": "async func(key: string)", "capability kv": "offered" },
  demands: { "wit lifecycle.hello": "async func()" },
  takes: { manifest: request(["id"], "id", "name") },
  gives: { answer: request(["id"], "id") },
  events: { "job.updated": { version: 7, payload: request(["id"], "id") } },
});

const api = (version: string, shape: ApiShape = SHAPE, supported = [version]): CurrentApi => ({
  title: "plugin API",
  version,
  supported,
  versionIn: "the WIT",
  supportedIn: "the list",
  shape,
});
const stored = (
  version: string,
  released: Fingerprint["released"] = null,
  shape = SHAPE,
  folder = lineOf(version),
): StoredFingerprint => ({ folder, fingerprint: { version, released, shape } });

const RELEASED = [stored("0.6.0", "v0.9.0")];
/** A shape with other entries in one part; `undefined` takes one away. */
const changed = <P extends keyof ApiShape>(
  part: P,
  entries: Record<string, ApiShape[P][string] | undefined>,
) => {
  const all = Object.entries({ ...SHAPE[part], ...entries }).filter(([, value]) => value !== undefined);
  return shapeOf({ ...SHAPE, [part]: Object.fromEntries(all) });
};
const problem = (shape: ApiShape, version = "0.6.0", files = RELEASED) =>
  problemsOf(api(version, shape), files).join("\n");

describe("a released API", () => {
  it("is fine as it was", () => {
    expect(problemsOf(api("0.6.0"), RELEASED)).toEqual([]);
  });

  it.each([
    [
      "a field that is gone",
      changed("takes", { manifest: request(["id"], "id") }),
      "manifest.name: the field is gone",
    ],
    [
      "a new required field",
      changed("takes", { manifest: request(["id", "api"], "id", "name", "api") }),
      "manifest.api: new required field",
    ],
    [
      "a renamed WIT function",
      changed("facts", { "wit kv.get": undefined, "wit kv.read": "async func(key: string)" }),
      "wit kv.get: is gone",
    ],
    [
      "a changed WIT function",
      changed("facts", { "wit kv.get": "async func(key: string, scope: string)" }),
      'wit kv.get: was "async func(key: string)" and is "async func(key: string, scope: string)"',
    ],
    [
      "a function every plugin must have",
      changed("demands", { "wit lifecycle.ping": "func()" }),
      "wit lifecycle.ping: is new",
    ],
    ["an answer that is gone", changed("gives", { answer: undefined }), "answer: is gone"],
  ])("needs a new line for %s", (_, shape, what) => {
    const message = problem(shape);
    expect(message).toContain(`breaking: ${what}`);
    expect(message).toContain("raise the version from 0.6.0 to 0.7.0 (the WIT), then run pnpm api:update");
    // A patch is not enough.
    expect(problem(shape, "0.6.1")).toContain("from 0.6.1 to 0.7.0");
  });

  it.each([
    [
      "a new optional field",
      changed("takes", { manifest: request(["id"], "id", "name", "icon") }),
      "manifest.icon: new optional field",
    ],
    ["a new function", changed("facts", { "wit kv.count": "async func()" }), "wit kv.count: is new"],
    ["a new page call", changed("takes", { "page call count": {} }), "page call count: is new"],
  ])("needs only a patch for %s", (_, shape, what) => {
    const message = problem(shape);
    expect(message).toContain(`addition: ${what}`);
    expect(message).toContain("raise the version from 0.6.0 to 0.6.1");
    // Then only the new fingerprint is missing.
    expect(problem(shape, "0.6.1")).toMatch(
      /^The plugin API 0\.6\.1 has no fingerprint: run pnpm api:update/,
    );
  });

  it("is compared with its last release, whatever was recorded since", () => {
    const addition = changed("facts", { "wit kv.count": "async func()" });
    const files = [...RELEASED, stored("0.6.1", null, addition)];
    expect(problem(addition, "0.6.1", files)).toBe("");
    const breaking = changed("facts", { "wit kv.get": undefined });
    expect(problem(breaking, "0.6.1", files)).toContain("raise the version from 0.6.1 to 0.7.0");
  });

  it("does not go back to a lower version", () => {
    expect(problem(SHAPE, "0.5.9")).toContain("0.5.9, lower than 0.6.0, which v0.9.0 has");
  });
});

describe("a part of something that was there", () => {
  const route = (parts: ApiShape["takes"]) =>
    shapeOf({ facts: { "GET /jobs": "a question" }, takes: { "page call kv.set": {}, ...parts } });
  const from = (before: ApiShape, after: ApiShape) =>
    problem(after, "0.6.0", [stored("0.6.0", "v0.9.0", before)]);
  const query = (required: readonly string[]) => ({ "GET /jobs, query": request(required, "page") });
  const limit = (maximum: number) => ({ "page call kv.set, value in bytes": { maximum } });

  it("is something more to send, or a new limit, for those who use it", () => {
    expect(from(route({}), route(query(["page"])))).toContain(
      "breaking: GET /jobs, query.page: new required",
    );
    expect(from(route({}), route(query([])))).toContain("addition: GET /jobs, query.page: new optional");
    expect(from(route({}), route(limit(5)))).toContain(
      "breaking: page call kv.set, value in bytes: 'maximum'",
    );
    expect(from(route(limit(5)), route({}))).toContain(
      "addition: page call kv.set, value in bytes: 'maximum'",
    );
    expect(from(route(query([])), route({}))).toContain("breaking: GET /jobs, query.page: the field is gone");
  });

  it("is an addition together with it", () => {
    const more = {
      "GET /new, query": request(["page"], "page"),
      "page call count, value in bytes": { maximum: 5 },
    };
    const { facts, takes } = route(more);
    const after = shapeOf({
      facts: { ...facts, "GET /new": "a question" },
      takes: { ...takes, "page call count": {} },
    });
    expect(from(route({}), after)).not.toContain("breaking");
  });
});

describe("a difference that no rule knows", () => {
  // Nobody refers to the type in a way that the rules follow.
  const odd = (note: string) =>
    shapeOf({ ...SHAPE, takes: { manifest: { patternProperties: { a: { note } } } } });
  const same = (type: string) =>
    shapeOf({
      ...SHAPE,
      gives: { answer: { $ref: `#/types/${type}` } },
      types: { [type]: request(["id"], "id") },
    });

  it("is breaking, whatever it is", () => {
    expect(problem(odd("new"), "0.6.0", [stored("0.6.0", "v0.9.0", odd("old"))])).toContain("breaking");
  });

  it("is none when only names of types or the order changed", () => {
    expect(problem(same("Other"), "0.6.0", [stored("0.6.0", "v0.9.0", same("One"))])).toBe("");
  });

  it("may be written into a released file, but no change with a rule", () => {
    const [released] = [stored("0.6.0", "v0.9.0", same("One"))];
    expect(renotedOf(api("0.6.0", same("Other")), [released])).toEqual({
      ...released.fingerprint,
      shape: same("Other"),
    });
    expect(() => renotedOf(api("0.6.0"), [stored("0.6.0", "v0.9.0", odd("old"))])).toThrow(
      "more than its notation",
    );
    expect(renotedOf(api("0.6.0"), [stored("0.6.0")])).toBeUndefined();
  });
});

describe("an API no release has", () => {
  const files = [stored("0.6.0")];

  it("may change under its version, but not unseen", () => {
    const message = problem(changed("facts", { "capability kv": undefined }), "0.6.0", files);
    expect(message).toContain("breaking: capability kv: is gone");
    expect(message).toContain("would need 0.7.0 if a release had 0.6.0");
    expect(message).toContain("run pnpm api:update and commit the file");
  });

  it("leaves nothing behind when its version rises", () => {
    expect(problem(SHAPE, "0.6.1", [...files, stored("0.6.1")])).toContain("0.6.0 was never released");
  });
});

describe("an event", () => {
  const event = (version: number, ...fields: string[]) =>
    changed("events", { "job.updated": { version, payload: request(["id"], ...fields) } });

  it("may change in any way when its own version rises", () => {
    expect(problem(event(8, "other"))).toContain("to 0.6.1");
    expect(problem(event(7, "other"))).toContain("to 0.7.0");
    expect(problem(event(6, "id"))).toContain("to 0.7.0");
    expect(problem(event(7, "id", "more"))).toContain("to 0.6.1");
  });
});

describe("the folders of the versions", () => {
  const old = stored("0.5.3", "v0.8.0");

  it("are those of the list", () => {
    expect(problemsOf(api("0.6.0", SHAPE, ["0.6.0", "0.5.3"]), [...RELEASED, old])).toEqual([]);
    expect(problemsOf(api("0.6.0"), [...RELEASED, old])).toEqual([
      "The plugin API 0.5 has a folder, but the list does not list it: delete the folder to drop the version, or list it.",
    ]);
    expect(problemsOf(api("0.6.0", SHAPE, ["0.6.0", "0.5.3"]), RELEASED)).toEqual([
      "The plugin API 0.5 is listed in the list, but has no folder: remove it there to drop the version, or run pnpm api:update.",
    ]);
  });

  it("hold the versions of their line", () => {
    const misplaced = stored("0.6.0", null, SHAPE, "0.5");
    expect(problemsOf(api("0.6.0"), [misplaced])[0]).toBe(
      "The fingerprint of the plugin API 0.6.0 lies in the folder '0.5'.",
    );
  });
});

describe("the update", () => {
  const addition = changed("facts", { "wit kv.count": "async func()" });

  it("writes the version no release has, and takes away those that never got one", () => {
    expect(updateOf(api("0.6.0", addition), [stored("0.6.0")])).toEqual({
      write: { version: "0.6.0", released: null, shape: addition },
      remove: [],
    });
    expect(updateOf(api("0.6.2", addition), [...RELEASED, stored("0.6.1")])).toMatchObject({
      write: { version: "0.6.2" },
      remove: ["0.6.1"],
    });
  });

  it("refuses to change a released version", () => {
    expect(() => updateOf(api("0.6.0", addition), RELEASED)).toThrow("from 0.6.0 to 0.6.1");
    // Also one that is not the highest.
    const files = [stored("0.6.0", "v0.9.0", addition), stored("0.6.1", "v0.9.1")];
    expect(() => updateOf(api("0.6.1", addition), files)).toThrow("from 0.6.1 to 0.6.2");
    expect(updateOf(api("0.6.0"), RELEASED)).toEqual({ remove: [] });
  });

  it("marks a release once", () => {
    const marked = updateOf(api("0.6.0"), [stored("0.6.0")], "v0.9.0");
    expect(marked.write?.released).toBe("v0.9.0");
    expect(updateOf(api("0.6.0"), RELEASED, "v0.9.1")).toEqual({ remove: [] });
  });
});

it("versions rise by their rules, before 1.0 and after", () => {
  expect([raised("0.6.3", "breaking"), raised("0.6.3", "addition")]).toEqual(["0.7.0", "0.6.4"]);
  expect([raised("6.1.2", "breaking"), raised("6.1.2", "addition")]).toEqual(["7.0.0", "6.2.0"]);
  expect([lineOf("0.6.3"), lineOf("6.1.2")]).toEqual(["0.6", "6"]);
  expect(() => lineOf("1.0")).toThrow("no version of an API");
});
