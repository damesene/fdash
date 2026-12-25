import { isDeepStrictEqual } from "node:util";
import { isSchema, optionsOf, valuesOf, without } from "./compare-schemas.ts";
import type { ApiShape, JsonSchema } from "./shape.ts";

type Types = ApiShape["types"];

/**
 * Whether two shapes say the same, whatever their types are called and in whatever order lists of names stand. It
 * knows no rules about changes, so it finds what the comparison by rules passed over.
 */
export const sameShape = (before: ApiShape, after: ApiShape): boolean =>
  isDeepStrictEqual(plain(before), plain(after));

const plain = ({ types, takes, gives, events, facts, demands }: ApiShape) => ({
  facts,
  demands,
  takes: each(takes, (schema) => expanded(schema, types)),
  gives: each(gives, (schema) => expanded(schema, types)),
  events: each(events, ({ version, payload }) => ({ version, payload: expanded(payload, types) })),
});

const each = <T>(record: Readonly<Record<string, T>>, change: (value: T) => unknown) =>
  Object.fromEntries(Object.entries(record).map(([name, value]) => [name, change(value)]));

/** Keywords written in one way below. */
const REWRITTEN = ["const", "enum", "anyOf", "oneOf", "required"];
/** Their keys are names, not keywords. */
const MAPS = ["properties", "patternProperties"];

/** The schema with every type in its place. `within`: the types it stands in, the outermost first. */
function expanded(schema: JsonSchema, types: Types, within: readonly string[] = []): unknown {
  if (typeof schema.$ref === "string") {
    const name = schema.$ref.replace("#/types/", "");
    const beside = without(schema, ["$ref"]);
    const at = within.indexOf(name);
    // A type that contains itself: how far up it stands, not what it is called.
    if (at >= 0) return { again: within.length - at, beside };
    return expanded({ ...types[name], ...beside }, types, [...within, name]);
  }
  const inner = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(inner) : isSchema(value) ? expanded(value, types, within) : value;
  const options = optionsOf(schema, types);
  const rest = without(schema, options === undefined ? REWRITTEN : [...REWRITTEN, "type"]);
  const required = Array.isArray(schema.required) ? schema.required : [];
  return {
    values: valuesOf(schema)
      ?.map((value) => JSON.stringify(value))
      .sort(),
    required: required.map(String).sort(),
    options: options && each(Object.fromEntries(options), inner),
    ...Object.fromEntries(
      Object.entries(rest).map(([keyword, value]) => {
        if (keyword === "default") return [keyword, value];
        return [keyword, MAPS.includes(keyword) && isSchema(value) ? each(value, inner) : inner(value)];
      }),
    ),
  };
}
