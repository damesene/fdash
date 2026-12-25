import { readWitSources } from "@fdash-app/wit-codegen";
import { describe, expect, it } from "vitest";
import { compareShapes } from "./compare-shapes.ts";
import { declarationFacts } from "./declaration-facts.ts";
import { witShape } from "./wit-shape.ts";

const sources = await readWitSources();
type Edit = readonly [from: string, to: string];

/** What changes of the real WIT mean. The first are part of what was there before. */
function changes(edit: Edit, ...earlier: Edit[]) {
  const edited = (from: typeof sources, [old, now]: Edit) => {
    const result = from.map(({ name, source }) => ({ name, source: source.replace(old, now) }));
    expect(result, `${old} is not in the WIT`).not.toEqual(from);
    return result;
  };
  const before = earlier.reduce(edited, sources);
  return compareShapes(witShape(before), witShape(edited(before, edit)));
}
/** The kinds of all changes, each once: one breaking change is enough. */
const verdict = (...edits: Parameters<typeof changes>) => {
  const kinds = changes(...edits).map(({ kind }) => kind);
  return kinds.includes("breaking") ? "breaking" : kinds.length > 0 ? "addition" : "nothing";
};
const before = (text: string, added: string): Edit => [text, `${added}\n${text}`];
const after = (text: string, added: string): Edit => [text, `${text}\n${added}`];

describe("a function of the WIT", () => {
  it("that is renamed is gone, and new under its other name", () => {
    expect(changes(["  fetch: async func", "  request: async func"])).toEqual([
      { kind: "breaking", text: "wit http.fetch: is gone" },
      { kind: "addition", text: "wit http.request: is new" },
    ]);
  });

  it("that is new is an addition, unless every plugin must have it", () => {
    const added = "ping: async func(text: string) -> result<string, plugin-error>;";
    // In a linked interface, one read from the component, one a plugin may export and one it must.
    expect(changes(before("  finish: async func", added))).toEqual([
      { kind: "addition", text: "wit bytes.ping: is new" },
    ]);
    expect(changes(before("  fetch: async func", added))).toEqual([
      { kind: "addition", text: "wit http.ping: is new" },
    ]);
    expect(changes(before("  invoke: async func", added))).toEqual([
      { kind: "addition", text: "wit commands.ping: is new" },
    ]);
    expect(changes(before("  deactivate: async func", added))).toEqual([
      { kind: "breaking", text: "wit lifecycle.ping: is new" },
    ]);
  });

  it.each<[string, Edit]>([
    [
      "another parameter",
      ["fetch: async func(call: call-id,", "fetch: async func(call: call-id, x: option<u32>,"],
    ],
    [
      "parameters in another order",
      [
        "get: async func(call: call-id, scope: kv-scope, key: string)",
        "get: async func(call: call-id, key: string, scope: kv-scope)",
      ],
    ],
    ["no answer any more", ["-> result<http-response, plugin-error>", "-> result<_, plugin-error>"]],
    ["another answer", ["-> result<http-response, plugin-error>", "-> result<string, plugin-error>"]],
  ])("with %s breaks", (_, edit) => {
    expect(verdict(edit)).toBe("breaking");
  });
});

/** A plugin built before answers what it did then: nothing, where a record of only optional fields is read now. */
describe("an answer that comes or goes", () => {
  const READY = [
    "  record activation {",
    "  record ready {\n    note: option<string>,\n  }\n  record activation {",
  ] as const;
  const nothing = "activate: async func(activation: activation) -> result<_, plugin-error>;";
  const ready = "activate: async func(activation: activation) -> result<ready, plugin-error>;";

  it("breaks where a plugin gives it", () => {
    const answer = "wit lifecycle.activate, answer";
    expect(changes([nothing, ready], READY)).toEqual([{ kind: "breaking", text: `${answer}: is new` }]);
    expect(changes([ready, nothing], READY, [nothing, ready])).toEqual([
      { kind: "breaking", text: `${answer}: is gone` },
    ]);
    const close = "close: async func(call: call-info, mount: mount-id)";
    const some = (result: string) => `${close} -> result<${result}, plugin-error>;`;
    expect(verdict([some("_"), some("option<string>")])).toBe("breaking");
  });

  it("is an addition where fdash gives it, and breaks when it goes", () => {
    const [none, one] = ["_", "string"].map(
      (result) => `key: string, value: json) -> result<${result}, plugin-error>;`,
    );
    const comes: Edit = [none ?? "", one ?? ""];
    expect(changes(comes)).toEqual([{ kind: "addition", text: "wit kv.set, answer: is new" }]);
    expect(changes([one ?? "", none ?? ""], comes)).toEqual([
      { kind: "breaking", text: "wit kv.set, answer: is gone" },
    ]);
  });
});

/** What was tried with a component built for 0.6.0 (ADR-0048), and what follows from how values are converted. */
describe("a type of the WIT", () => {
  it.each<[string, Edit]>([
    ["a case of what plugins propose", after("  variant operation {", "    touch(mkdir-op),")],
    ["an action of a command", after("  variant action {", "    reload,")],
    ["a policy", after("  enum conflict-policy {", "    newest,")],
    ["a level of the log", after("  enum log-level {", "    trace,")],
    ["an optional field that a plugin may send", after("  record plan {", "    note: option<string>,")],
    ["an optional field that a plugin gets", after("  record caller {", "    age: option<u32>,")],
    ["a field that a plugin gets", after("  record caller {", "    age: u32,")],
    ["an optional field that goes both ways", after("  record entry {", "    tagged: option<bool>,")],
    ["a field that a plugin may leave out now", ["    text: string,\n  }", "    text: option<string>,\n  }"]],
  ])("grows by %s: an addition", (_, edit) => {
    expect(verdict(edit)).toBe("addition");
  });

  it.each<[string, Edit]>([
    ["a value that plugins get", after("  enum output-decision {", "    ask,")],
    ["a value that goes both ways", after("  enum entry-kind {", "    device,")],
    ["a case that goes both ways", after("  variant path-segment {", "    wide(string),")],
    ["a code of an error", after("    io-error,", "    too-large,")],
    ["an optional field of an error", after("  record plugin-error {", "    hint: option<string>,")],
    ["a field that plugins must send", after("  record plan {", "    note: string,")],
  ])("grows by %s: breaking", (_, edit) => {
    expect(verdict(edit)).toBe("breaking");
  });

  it.each<[string, Edit]>([
    ["a case that is gone", ["    rename(rename-op),\n", ""]],
    ["a case with another name", ["    rename(rename-op),", "    move-in-place(rename-op),"]],
    ["a case with another value", ["    rename(rename-op),", "    rename(mkdir-op),"]],
    ["a value that is gone", ["    overwrite-if-newer,\n", ""]],
    ["a field that is gone", ["    display-name: string,\n", ""]],
    [
      "a field that may be missing where plugins get it",
      ["    display-name: string,", "    display-name: option<string>,"],
    ],
    ["another number", ["    source-size: u64,", "    source-size: u32,"]],
    ["another number everywhere", ["  type time-ms = s64;", "  type time-ms = u64;"]],
    ["the number of a mount for that of a stream", ["    body: stream-id,", "    body: call-id,"]],
    ["a stream with another number", ["  type stream-id = u32;", "  type stream-id = u64;"]],
  ])("has %s: breaking", (_, edit) => {
    expect(verdict(edit)).toBe("breaking");
  });

  it("that only plugins sent stays so for them when a new function gives it to others", () => {
    const given: Edit = before(
      "  fetch: async func",
      "  last-plan: async func(call: call-id) -> result<plan, plugin-error>;",
    );
    const uses: Edit = [
      "  use types.{call-id, plugin-error, stream-id};\n\n  record http-header",
      "  use types.{call-id, plan, plugin-error, stream-id};\n\n  record http-header",
    ];
    expect(changes(given, uses)).toEqual([{ kind: "addition", text: "wit http.last-plan: is new" }]);
    const both = [uses, given];
    expect(verdict(after("  variant operation {", "    touch(mkdir-op),"), ...both)).toBe("breaking");
  });

  it("with another comment or order says the same", () => {
    expect(changes(["interface kv {", "/// Another text.\ninterface kv {"])).toEqual([]);
    expect(changes(["    ask,\n    overwrite,\n", "    overwrite,\n    ask,\n"])).toEqual([]);
  });
});

it("the entry of a JavaScript plugin has a text for each function and none for a comment", () => {
  const source = `/** Text. */
export interface HostKv { /** More. */ get(key: string): void; set(key: string): void }
export interface Entry { name: string; size?: number } // data
export type Kind = "a" | "b";`;
  expect(declarationFacts("a.ts", source)).toEqual({
    "js HostKv.get": "get(key: string): void",
    "js HostKv.set": "set(key: string): void",
    "js Entry": "interface Entry { name: string; size?: number; }",
    "js Kind": 'type Kind = "a" | "b"',
  });
});
