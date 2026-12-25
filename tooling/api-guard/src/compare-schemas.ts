import { isDeepStrictEqual } from "node:util";
import type { Change, ChangeKind, JsonSchema } from "./shape.ts";

/** `takes`: fdash reads the value, others send it. `gives`: the other way round. */
export type Direction = "takes" | "gives";

type Types = Readonly<Record<string, JsonSchema>>;

/** Largest allowed values. A lower one, or a new one, refuses what was allowed. */
const UPPER_LIMITS = ["maximum", "exclusiveMaximum", "maxLength", "maxItems", "maxProperties"];
const LOWER_LIMITS = ["minimum", "exclusiveMinimum", "minLength", "minItems", "minProperties"];
/** Keywords that hold one schema. */
const NESTED = ["items", "propertyNames"];

const UNIONS = ["anyOf", "oneOf"];
const isUnion = (schema: JsonSchema) => UNIONS.some((keyword) => keyword in schema);

export const without = (schema: JsonSchema, keywords: readonly string[]): JsonSchema =>
  Object.fromEntries(Object.entries(schema).filter(([keyword]) => !keywords.includes(keyword)));
export const isSchema = (value: unknown): value is JsonSchema =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const quoted = (value: unknown) => JSON.stringify(value) ?? "nothing";

/**
 * Finds what changed between two schemas (docs/adr/0048). It knows the changes that are safe for the other side
 * and calls every other difference breaking, also one in a keyword it has never seen.
 */
export class SchemaComparison {
  readonly changes: Change[] = [];
  readonly #before: Types;
  readonly #after: Types;
  /** The pairs of named types that were compared: each is reported once, and may contain itself. */
  readonly #seen = new Set<string>();

  /** Types in which any change is breaking. What is inside them must be among them. */
  readonly #strict: ReadonlySet<string>;

  constructor(before: Types, after: Types, strict: ReadonlySet<string> = new Set()) {
    this.#before = before;
    this.#after = after;
    this.#strict = strict;
  }

  compare(before: JsonSchema, after: JsonSchema, direction: Direction, at: string): void {
    const [from, to] = [before.$ref, after.$ref];
    if (typeof from === "string" && typeof to === "string") {
      // What stands beside the reference, such as a default, belongs to this place and not to the type.
      this.#one(without(before, ["$ref"]), without(after, ["$ref"]), direction, at);
      const pair = `${direction} ${from} ${to}`;
      if (this.#seen.has(pair)) return;
      this.#seen.add(pair);
      const [old, now] = [resolve({ $ref: from }, this.#before), resolve({ $ref: to }, this.#after)];
      const earlier = this.changes.length;
      this.#options(old, now, direction, `${typeName(to)} (fdash ${direction} it)`);
      if (this.#strict.has(typeName(from)))
        for (const { text } of this.changes.splice(earlier)) this.#add("breaking", text);
    } else this.#options(resolve(before, this.#before), resolve(after, this.#after), direction, at);
  }

  #add(kind: ChangeKind, text: string): void {
    this.changes.push({ kind, text });
  }

  /** Something more is possible: fine for those who send it, unknown to those who receive it. */
  #more(direction: Direction, text: string): void {
    this.#add(direction === "takes" ? "addition" : "breaking", text);
  }

  /** A schema that is no union is one with a single option. */
  #options(before: JsonSchema, after: JsonSchema, direction: Direction, at: string): void {
    const old = optionsOf(before, this.#before);
    const now = optionsOf(after, this.#after);
    if (old === undefined && now === undefined) {
      this.#one(before, after, direction, at);
      return;
    }
    // What stands beside the options, such as a default.
    const beside = [isUnion(before) ? before : {}, isUnion(after) ? after : {}] as const;
    this.#one(without(beside[0], UNIONS), without(beside[1], UNIONS), direction, at);
    const was = old ?? byTag([before], this.#before);
    const is = now ?? byTag([after], this.#after);
    for (const [tag, option] of was) {
      const same = is.get(tag);
      if (same === undefined) this.#add("breaking", `${at}: '${tag}' is gone`);
      else this.compare(option, same, direction, was.size > 1 ? `${at} '${tag}'` : at);
    }
    for (const tag of is.keys()) if (!was.has(tag)) this.#more(direction, `${at}: '${tag}' is new`);
  }

  #one(before: JsonSchema, after: JsonSchema, direction: Direction, at: string): void {
    this.#values(before, after, direction, at);
    this.#properties(before, after, direction, at);
    this.#limits(before, after, direction, at);
    this.#additional(before, after, direction, at);
    const handled = [
      ...["const", "enum", "properties", "required", "additionalProperties"],
      ...[...UPPER_LIMITS, ...LOWER_LIMITS],
    ];
    for (const keyword of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const [old, now] = [before[keyword], after[keyword]];
      if (handled.includes(keyword)) continue;
      if (NESTED.includes(keyword) && isSchema(old) && isSchema(now))
        this.compare(old, now, direction, `${at}${keyword === "items" ? "[]" : " (names)"}`);
      else if (keyword === "prefixItems" && listOf(old).length === listOf(now).length)
        for (const [index, item] of listOf(old).entries())
          this.compare(item as JsonSchema, listOf(now)[index] as JsonSchema, direction, `${at}[${index}]`);
      else if (!isDeepStrictEqual(old, now))
        this.#add("breaking", `${at}: '${keyword}' was ${quoted(old)} and is ${quoted(now)}`);
    }
  }

  #values(before: JsonSchema, after: JsonSchema, direction: Direction, at: string): void {
    const [old, now] = [valuesOf(before), valuesOf(after)];
    if (old === undefined && now === undefined) return;
    if (old === undefined || now === undefined) {
      const [was, is] = [old, now].map((values) => (values === undefined ? "any value" : quoted(values)));
      this.#add("breaking", `${at}: allowed ${was} and now ${is}`);
      return;
    }
    for (const value of old)
      if (!now.includes(value)) this.#add("breaking", `${at}: the value ${quoted(value)} is gone`);
    for (const value of now)
      if (!old.includes(value)) this.#more(direction, `${at}: the value ${quoted(value)} is new`);
  }

  #properties(before: JsonSchema, after: JsonSchema, direction: Direction, at: string): void {
    const old = isSchema(before.properties) ? before.properties : {};
    const now = isSchema(after.properties) ? after.properties : {};
    for (const [name, schema] of Object.entries(old)) {
      const same = now[name];
      const field = `${at}.${name}`;
      if (!isSchema(schema) || !isSchema(same)) {
        this.#add("breaking", `${field}: the field is gone`);
        continue;
      }
      const [was, is] = [before, after].map((owner) => listOf(owner.required).includes(name));
      if (was && !is) this.#add(direction === "takes" ? "addition" : "breaking", `${field}: is optional now`);
      if (!was && is) this.#add(direction === "takes" ? "breaking" : "addition", `${field}: is required now`);
      this.compare(schema, same, direction, field);
    }
    for (const name of Object.keys(now)) {
      if (name in old) continue;
      const required = listOf(after.required).includes(name);
      const text = `${at}.${name}: new ${required ? "required" : "optional"} field`;
      if (direction === "takes") this.#add(required ? "breaking" : "addition", text);
      else if (before.additionalProperties === false)
        this.#add("breaking", `${text}, which those who know the type of before refuse`);
      else this.#add("addition", text);
    }
  }

  #limits(before: JsonSchema, after: JsonSchema, direction: Direction, at: string): void {
    for (const keyword of [...UPPER_LIMITS, ...LOWER_LIMITS]) {
      const [old, now] = [before[keyword], after[keyword]];
      if (old === now) continue;
      const raised = typeof now !== "number" || (typeof old === "number" && now > old);
      const lowered = typeof now !== "number" || (typeof old === "number" && now < old);
      const wider = old !== undefined && (UPPER_LIMITS.includes(keyword) ? raised : lowered);
      const text = `${at}: '${keyword}' was ${quoted(old)} and is ${quoted(now)}`;
      this.#add(wider && direction === "takes" ? "addition" : "breaking", text);
    }
  }

  /** What an object may hold besides its fields: nothing (`false`), values of one type, or anything. */
  #additional(before: JsonSchema, after: JsonSchema, direction: Direction, at: string): void {
    const [old, now] = [before.additionalProperties, after.additionalProperties];
    if (isDeepStrictEqual(old, now) && !isSchema(old)) return;
    if (isSchema(old) && isSchema(now)) {
      this.compare(old, now, direction, `${at}.*`);
      return;
    }
    const text = `${at}: other fields were ${allowed(old)} and are ${allowed(now)}`;
    this.#add(old === false && direction === "takes" ? "addition" : "breaking", text);
  }
}

const allowed = (additional: unknown) =>
  additional === false ? "refused" : isSchema(additional) ? "of one type" : "ignored";

export const typeName = (reference: string) => reference.replace("#/types/", "");

function resolve(schema: JsonSchema, types: Types): JsonSchema {
  if (typeof schema.$ref !== "string") return schema;
  const found = types[typeName(schema.$ref)];
  if (found === undefined) throw new Error(`The fingerprint has no type '${schema.$ref}'`);
  // A reference may have other keywords beside it.
  return { ...resolve(found, types), ...without(schema, ["$ref"]) };
}

export function valuesOf(schema: JsonSchema): readonly unknown[] | undefined {
  if ("const" in schema) return [schema.const];
  return Array.isArray(schema.enum) ? schema.enum : undefined;
}

export function optionsOf(schema: JsonSchema, types: Types): ReadonlyMap<string, JsonSchema> | undefined {
  // zod writes a union of plain types as a list of their names.
  if (Array.isArray(schema.type))
    return byTag(
      schema.type.map((type: unknown) => ({ ...schema, type })),
      types,
    );
  const options = schema.anyOf ?? schema.oneOf;
  return Array.isArray(options) ? byTag(options.filter(isSchema), types) : undefined;
}

/** The options of a union by what tells them apart: the fields with one fixed value, else the type and its position. */
function byTag(options: readonly JsonSchema[], types: Types): ReadonlyMap<string, JsonSchema> {
  const tagged = new Map<string, JsonSchema>();
  for (const option of options) {
    const { properties, type } = resolve(option, types);
    const fields = isSchema(properties) ? Object.entries(properties) : [];
    const fixed = fields.flatMap(([name, value]) =>
      isSchema(value) && "const" in value ? [`${name}: ${String(value.const)}`] : [],
    );
    const tag = fixed.length > 0 ? fixed.join(", ") : typeof type === "string" ? type : "value";
    let unique = tag;
    for (let count = 2; tagged.has(unique); count += 1) unique = `${tag} ${count}`;
    tagged.set(unique, option);
  }
  return tagged;
}
