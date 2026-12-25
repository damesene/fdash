import { describe, expect, it } from "vitest";
import { compareShapes, knownChanges } from "./compare-shapes.ts";
import type { ApiShape, Change } from "./shape.ts";
import { readFingerprints } from "./stored-fingerprints.ts";

type Node = Record<string, unknown>;
/** Changes a schema and answers how to take that back; nothing when the schema has no such part. */
type Mutation = (schema: Node) => (() => void) | undefined;

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Sets a keyword, or takes it away with `undefined`. */
function put(schema: Node, keyword: string, value: unknown): () => void {
  const before = { ...schema };
  if (value === undefined) delete schema[keyword];
  else schema[keyword] = value;
  return () => {
    for (const key of Object.keys(schema)) delete schema[key];
    Object.assign(schema, before);
  };
}
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const without = (list: unknown[], at: number) => list.filter((_, index) => index !== at);
const first = (value: unknown) => (isNode(value) ? Object.keys(value)[0] : undefined);
const optionsIn = (schema: Node) => (Array.isArray(schema.oneOf) ? "oneOf" : "anyOf");

/** Every one is a change that somebody can notice. `breaking`: whoever sends or receives the value. */
const MUTATIONS: Readonly<Record<string, { readonly breaking: boolean; readonly make: Mutation }>> = {
  "a field is gone": {
    breaking: true,
    make(schema) {
      const name = first(schema.properties);
      if (name === undefined) return undefined;
      const { [name]: _, ...rest } = schema.properties as Node;
      const required = listOf(schema.required).filter((each) => each !== name);
      const undo = put(schema, "properties", rest);
      const undoRequired = put(schema, "required", required);
      return () => {
        undoRequired();
        undo();
      };
    },
  },
  "a field is new": {
    breaking: false,
    make: (schema) =>
      isNode(schema.properties) ? put(schema, "properties", { ...schema.properties, zz: {} }) : undefined,
  },
  "a field is no longer required": {
    breaking: false,
    make: (schema) =>
      Array.isArray(schema.required) && schema.required.length > 0
        ? put(schema, "required", without(schema.required, 0))
        : undefined,
  },
  "a field is required now": {
    breaking: false,
    make(schema) {
      const required = listOf(schema.required);
      const name = Object.keys(isNode(schema.properties) ? schema.properties : {}).find(
        (each) => !required.includes(each),
      );
      return name === undefined ? undefined : put(schema, "required", [...required, name]);
    },
  },
  "a value is gone": {
    breaking: true,
    make: (schema) =>
      Array.isArray(schema.enum) && schema.enum.length > 1
        ? put(schema, "enum", without(schema.enum, 0))
        : undefined,
  },
  "a value is new": {
    breaking: false,
    make: (schema) =>
      Array.isArray(schema.enum) ? put(schema, "enum", [...listOf(schema.enum), "zz"]) : undefined,
  },
  "an option is gone": {
    breaking: true,
    make(schema) {
      const options = schema[optionsIn(schema)];
      if (!Array.isArray(options) || options.length < 2) return undefined;
      return put(schema, optionsIn(schema), without(options, 0));
    },
  },
  "an option is new": {
    breaking: false,
    make(schema) {
      const options = schema[optionsIn(schema)];
      if (!Array.isArray(options)) return undefined;
      const added = { type: "object", properties: { tag: { const: "zz" } }, required: ["tag"] };
      return put(schema, optionsIn(schema), [...listOf(options), added]);
    },
  },
  "the type is another": {
    breaking: true,
    make: (schema) => (typeof schema.type === "string" ? put(schema, "type", "zz") : undefined),
  },
  "a limit is new": {
    breaking: true,
    make: (schema) =>
      schema.type === "string" && schema.maxLength === undefined ? put(schema, "maxLength", 3) : undefined,
  },
  "the default is another": { breaking: false, make: (schema) => put(schema, "default", "zz") },
  "a keyword is unknown": { breaking: true, make: (schema) => put(schema, "zz", 1) },
};

/** Those that only one side notices: who gets the value, or who sends it. */
const NOTICED_BY = {
  "a value is new": ["gives"],
  "an option is new": ["gives"],
  "a field is no longer required": ["gives"],
  "a field is required now": ["takes"],
} as const;

/** Every schema in the shape, the ones in types and in other schemas among them, with its place. */
function schemasOf({ takes, gives, events, types }: ApiShape): [place: string, schema: Node][] {
  const found: [string, Node][] = [];
  const visit = (value: unknown, place: string) => {
    if (Array.isArray(value)) for (const [at, each] of value.entries()) visit(each, `${place}/${at}`);
    if (!isNode(value)) return;
    found.push([place, value]);
    for (const [keyword, inner] of Object.entries(value)) {
      if (keyword === "default") continue;
      // Their keys are names of fields.
      if (keyword === "properties" && isNode(inner))
        for (const [name, field] of Object.entries(inner)) visit(field, `${place}.${name}`);
      else visit(inner, `${place}/${keyword}`);
    }
  };
  for (const part of [takes, gives, types])
    for (const [name, schema] of Object.entries(part)) visit(schema, name);
  for (const [name, { payload }] of Object.entries(events)) visit(payload, name);
  return found;
}

/** At most this many schemas are changed in each way: enough to meet each kind of place, in a moment. */
const PLACES = 60;

describe("a change of a type of the WIT breaks", async () => {
  const [stored] = await readFingerprints("plugin");
  if (stored === undefined) throw new Error("No fingerprint of the plugin API");
  const before = stored.fingerprint.shape;
  const after = structuredClone(before);
  const types = Object.entries(after.types).filter(([name]) => name.startsWith("wit "));

  /** Whether the functions of the WIT have the type in what fdash takes or gives. */
  const goes = (direction: "takes" | "gives", type: string) => {
    let reached = JSON.stringify(
      Object.entries(before[direction]).filter(([name]) => name.startsWith("wit ")),
    );
    for (let size = 0; size !== reached.length; ) {
      size = reached.length;
      for (const [name, schema] of types)
        if (reached.includes(`"#/types/${name}"`) && !reached.includes(`<${name}>`))
          reached += `<${name}>${JSON.stringify(schema)}`;
    }
    return reached.includes(`<${type}>`);
  };
  const breaks = () => compareShapes(before, after).some(({ kind }) => kind === "breaking");

  it.each(Object.entries(NOTICED_BY))("where %s, whoever notices it", (name, [direction]) => {
    const verdicts = types.flatMap(([type, schema]) => {
      const undo = MUTATIONS[name]?.make(schema);
      if (undo === undefined) return [];
      const breaking = breaks();
      undo();
      return [{ type, breaking }];
    });
    expect(new Set(verdicts.map(({ breaking }) => breaking)).size).toBe(2);
    expect(verdicts).toEqual(verdicts.map(({ type }) => ({ type, breaking: goes(direction, type) })));
  });

  it("where it goes both ways, also by a field that nobody must send", () => {
    for (const [type, schema] of types) {
      const undo = MUTATIONS["a field is new"]?.make(schema);
      if (undo === undefined) continue;
      expect(breaks(), type).toBe(goes("takes", type) && goes("gives", type));
      undo();
    }
  });
});

describe.each(["plugin", "http"])("in the committed fingerprint of the API %s", async (name) => {
  const [stored] = await readFingerprints(name);
  if (stored === undefined) throw new Error(`No fingerprint of ${name}`);
  const before = stored.fingerprint.shape;
  const after = structuredClone(before);
  const schemas = schemasOf(after);

  it.each(Object.entries(MUTATIONS))("no change passes unseen where %s", (_, { breaking, make }) => {
    const missed: string[] = [];
    // The same places each time, spread over the whole file.
    const able = schemas.filter(([, schema]) => {
      const undo = make(schema);
      undo?.();
      return undo !== undefined;
    });
    const step = Math.max(1, Math.floor(able.length / PLACES));
    for (const [place, schema] of able.filter((_schema, index) => index % step === 0)) {
      const undo = make(schema);
      const changes: readonly Change[] = compareShapes(before, after);
      if (!changes.some(({ kind }) => !breaking || kind === "breaking")) missed.push(place);
      undo?.();
    }
    expect(able.length).toBeGreaterThan(0);
    expect(missed).toEqual([]);
    expect(knownChanges(before, after)).toEqual([]);
  });
});
