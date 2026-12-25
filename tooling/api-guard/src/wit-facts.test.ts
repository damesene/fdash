import { readWitSources } from "@fdash-app/wit-codegen";
import { expect, it } from "vitest";
import { compareShapes } from "./compare-shapes.ts";
import { declarationFacts } from "./declaration-facts.ts";
import { shapeOf } from "./shape.ts";
import { witFacts } from "./wit-facts.ts";

const sources = await readWitSources();
/** What a change of the real WIT means. */
const changes = (from: string, to: string) => {
  const edited = sources.map(({ name, source }) => ({ name, source: source.replace(from, to) }));
  expect(edited).not.toEqual(sources);
  return compareShapes(shapeOf(witFacts(sources)), shapeOf(witFacts(edited)));
};

it("a renamed function of the WIT is gone, and new under its other name", () => {
  expect(changes("  fetch: async func", "  request: async func")).toEqual([
    { kind: "breaking", text: "wit http.fetch: is gone" },
    { kind: "addition", text: "wit http.request: is new" },
  ]);
});

it("a new function is an addition, unless every plugin must have it", () => {
  const added = "ping: async func() -> result<_, plugin-error>;";
  const kinds = (before: string) => changes(before, `${added}\n${before}`).map(({ kind }) => kind);
  expect(kinds("  finish: async func")).toEqual(["addition"]);
  expect(kinds("  deactivate: async func")).toEqual(["breaking"]);
});

it("a new field of a record breaks, a new comment does not", () => {
  expect(changes("    user-id: string,", "    user-id: string,\n    age: u32,")).toMatchObject([
    { kind: "breaking", text: expect.stringContaining("wit types.caller: was") as string },
  ]);
  expect(changes("interface kv {", "/// Another text.\ninterface kv {")).toEqual([]);
});

it("the JavaScript form has a text for each function and none for a comment", () => {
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
