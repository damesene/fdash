import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type Direction, SchemaComparison } from "./compare-schemas.ts";
import { SchemaReader } from "./schema-reader.ts";

/** The changes from one zod schema to another, one line each. */
function changes(
  direction: Direction,
  before: z.ZodType,
  after: z.ZodType,
  exported: readonly [Record<string, z.ZodType>, Record<string, z.ZodType>] = [{}, {}],
): string[] {
  const [old, now] = [new SchemaReader(exported[0]), new SchemaReader(exported[1])];
  const [from, to] = [old.read(before), now.read(after)];
  const comparison = new SchemaComparison(old.types, now.types);
  comparison.compare(from, to, direction, "it");
  return comparison.changes.map(({ kind, text }) => `${kind}: ${text}`);
}

const A = z.object({ a: z.string() });
const both = (before: z.ZodType, after: z.ZodType) => [
  ...changes("takes", before, after),
  ...changes("gives", before, after),
];

describe("a field", () => {
  it("that is gone breaks everybody", () => {
    const text = "breaking: it.b: the field is gone";
    expect(both(A.extend({ b: z.string().optional() }), A)).toEqual([text, text]);
  });

  it("that is new breaks only those who must send it", () => {
    const required = A.extend({ b: z.string() });
    const optional = A.extend({ b: z.string().optional() });
    expect(changes("takes", A, required)).toEqual(["breaking: it.b: new required field"]);
    expect(changes("takes", A, optional)).toEqual(["addition: it.b: new optional field"]);
    expect(changes("gives", A, required)).toEqual(["addition: it.b: new required field"]);
    expect(changes("gives", A, optional)).toEqual(["addition: it.b: new optional field"]);
    // With a default nobody has to send it.
    expect(changes("takes", A, A.extend({ b: z.string().default("x") }))).toEqual([
      "addition: it.b: new optional field",
    ]);
  });

  it("that is new breaks those who read the type strictly", () => {
    const strict = z.strictObject({ a: z.string() });
    const [change] = changes("gives", strict, strict.extend({ b: z.string().optional() }));
    expect(change).toMatch(/^breaking: it\.b: new optional field, which .* refuse$/);
    expect(changes("takes", strict, strict.extend({ b: z.string().optional() }))).toEqual([
      "addition: it.b: new optional field",
    ]);
  });

  it("that becomes optional or required breaks the side that counted on it", () => {
    const optional = z.object({ a: z.string().optional() });
    expect(both(A, optional)).toEqual(["addition: it.a: is optional now", "breaking: it.a: is optional now"]);
    expect(both(optional, A)).toEqual(["breaking: it.a: is required now", "addition: it.a: is required now"]);
  });

  it("of another type breaks everybody", () => {
    expect(both(A, z.object({ a: z.number() })).every((change) => change.startsWith("breaking: it.a"))).toBe(
      true,
    );
  });
});

describe("a value", () => {
  it("that is new breaks those who receive it, one that is gone everybody", () => {
    const [two, three] = [z.enum(["a", "b"]), z.enum(["a", "b", "c"])];
    expect(both(two, three)).toEqual([
      'addition: it: the value "c" is new',
      'breaking: it: the value "c" is new',
    ]);
    expect(both(three, two)).toEqual([
      'breaking: it: the value "c" is gone',
      'breaking: it: the value "c" is gone',
    ]);
  });

  it("may be larger where fdash takes it", () => {
    const upTo = (length: number) => z.array(z.string().max(length));
    expect(changes("takes", upTo(3), upTo(4))).toEqual(["addition: it[]: 'maxLength' was 3 and is 4"]);
    expect(changes("takes", upTo(4), upTo(3))).toEqual(["breaking: it[]: 'maxLength' was 4 and is 3"]);
    expect(changes("gives", upTo(3), upTo(4))).toEqual(["breaking: it[]: 'maxLength' was 3 and is 4"]);
    expect(changes("takes", z.string(), z.string().max(4))[0]).toMatch(/^breaking/);
    expect(changes("takes", z.string().min(2), z.string().min(1))[0]).toMatch(/^addition/);
    expect(changes("takes", z.string().min(1), z.string().min(2))[0]).toMatch(/^breaking/);
  });

  it("with another pattern, default or type of its entries breaks", () => {
    expect(both(z.string().regex(/a/), z.string().regex(/b/)).join()).toMatch(/^breaking.*,breaking/);
    expect(changes("takes", z.string().default("a"), z.string().default("b"))[0]).toMatch(/^breaking/);
    const record = (value: z.ZodType) => z.record(z.string(), value);
    expect(changes("takes", record(z.string()), record(z.number()))[0]).toMatch(/^breaking: it\.\*/);
    expect(changes("gives", z.tuple([A]), z.tuple([z.object({})]))).toEqual([
      "breaking: it[0].a: the field is gone",
    ]);
  });
});

describe("a union", () => {
  const message = (type: string, field: z.ZodType) => z.object({ type: z.literal(type), field });
  const one = z.discriminatedUnion("type", [message("a", z.string()), message("b", z.string())]);

  it("finds its options by what names them, whatever their order", () => {
    const now = z.discriminatedUnion("type", [
      message("c", z.string()),
      message("b", z.number()),
      message("a", z.string()),
    ]);
    expect(changes("gives", one, now)).toEqual([
      expect.stringMatching(/^breaking: it 'type: b'\.field: 'type' was "string"/),
      "breaking: it: 'type: c' is new",
    ]);
    expect(changes("takes", one, now).at(-1)).toBe("addition: it: 'type: c' is new");
    expect(changes("takes", now, one)[0]).toBe("breaking: it: 'type: c' is gone");
  });

  it("may take the place of one type", () => {
    const wider = z.union([z.string(), z.null()]);
    expect(both(z.string(), wider)).toEqual(["addition: it: 'null' is new", "breaking: it: 'null' is new"]);
    const open = z.union([z.string(), A]);
    expect(changes("takes", open.default("a"), open.default("b"))).toEqual([
      `breaking: it: 'default' was "a" and is "b"`,
    ]);
  });
});

describe("a named type", () => {
  const named = (value: z.ZodType) => {
    const Inner = z.object({ value });
    return { Inner, Outer: z.object({ first: Inner, second: Inner }) };
  };

  it("is reported once under its name", () => {
    const [old, now] = [named(z.string()), named(z.string().optional())];
    expect(changes("gives", old.Outer, now.Outer, [old, now])).toEqual([
      "breaking: Inner (fdash gives it).value: is optional now",
    ]);
  });

  it("may have another name or stand in its place", () => {
    const { Inner, Outer } = named(z.string());
    expect(changes("gives", Outer, Outer, [{ Inner }, { Renamed: Inner }])).toEqual([]);
    expect(changes("gives", Outer, Outer, [{ Inner }, {}])).toEqual([]);
  });

  it("may have another default in each place", () => {
    const Inner = z.object({ value: z.string() });
    const outer = (value: string) => z.object({ first: Inner, second: Inner.default({ value }) });
    expect(changes("takes", outer("a"), outer("b"), [{ Inner }, { Inner }])).toEqual([
      `breaking: it.second: 'default' was {"value":"a"} and is {"value":"b"}`,
    ]);
  });

  it("may contain itself", () => {
    const tree = (value: z.ZodType) => {
      const Tree: z.ZodType = z.object({
        value,
        get children() {
          return z.array(Tree);
        },
      });
      return { Tree };
    };
    const [old, now] = [tree(z.string()), tree(z.number())];
    expect(changes("takes", old.Tree, now.Tree, [old, now])).toHaveLength(1);
  });
});

it("texts are no part of a shape", () => {
  expect(both(A.describe("old"), z.object({ a: z.string().describe("new") }))).toEqual([]);
});

it("what fingerprints cannot compare is refused, not passed over", () => {
  const odd = z.string().meta({ not: { const: "a" } });
  expect(() => new SchemaReader({ odd }).read(odd)).toThrow(/'not'/);
});
