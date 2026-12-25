import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { JsonSchema } from "./shape.ts";

/** Texts for people, and what only zod says: no part of the shape. */
const IGNORED = ["$schema", "$defs", "id", "title", "description", "examples", "deprecated"];
/** Keywords with schemas in them that `compare-schemas.ts` does not look into. */
const UNSUPPORTED = ["allOf", "not", "if", "dependentSchemas", "contains"];
/** Their keys are names, not keywords. */
const MAPS = ["properties", "patternProperties"];

/** Turns zod schemas into JSON Schema that names the types `exported` has, and collects these types. */
export class SchemaReader {
  readonly types: Record<string, JsonSchema> = {};
  readonly #names = z.registry<{ id: string }>();

  /** `exported`: values by their name; the schemas among them are types. */
  constructor(exported: Readonly<Record<string, unknown>>) {
    for (const [name, value] of Object.entries(exported)) {
      if (!(value instanceof z.ZodType) || this.#names.has(value)) continue;
      this.#names.add(value, { ...z.globalRegistry.get(value), id: name.replace(/Schema$/, "") });
    }
  }

  read(schema: z.ZodType): JsonSchema {
    // Also of what fdash gives: only so a type that refuses unknown fields differs from one that ignores them.
    const json = z.toJSONSchema(schema, { io: "input", metadata: this.#names, unrepresentable: "throw" });
    for (const [name, definition] of Object.entries(json.$defs ?? {})) {
      const type = shapeOnly(definition);
      // zod numbers what has no name and contains itself; one such type, any JSON, is all there is.
      const known = this.types[name];
      if (known !== undefined && !isDeepStrictEqual(known, type))
        throw new Error(`Two types are called '${name}': export the schema that contains itself`);
      this.types[name] = type;
    }
    return shapeOnly(json);
  }
}

function shapeOnly(schema: JsonSchema): JsonSchema {
  const kept = Object.entries(schema).filter(([keyword]) => !IGNORED.includes(keyword));
  return Object.fromEntries(
    kept.map(([keyword, value]) => {
      if (UNSUPPORTED.includes(keyword))
        throw new Error(`Fingerprints do not know the JSON Schema keyword '${keyword}' (compare-schemas.ts)`);
      if (keyword === "$ref") return [keyword, String(value).replace("#/$defs/", "#/types/")];
      if (MAPS.includes(keyword))
        return [
          keyword,
          Object.fromEntries(Object.entries(value as object).map(([name, each]) => [name, nested(each)])),
        ];
      // A default is a value and stays as it is.
      return [keyword, keyword === "default" ? value : nested(value)];
    }),
  );
}

function nested(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(nested);
  return typeof value === "object" && value !== null ? shapeOnly(value as JsonSchema) : value;
}
