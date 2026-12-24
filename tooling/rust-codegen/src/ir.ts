import type { ZodCheckDef, ZodDef, ZodSchema } from "./zod-schema.ts";

/** A schema reduced to what the Rust tables and types need. */
export type Node =
  | { readonly kind: "ref"; readonly name: string }
  | {
      readonly kind: "text";
      readonly format: "base64" | "url" | undefined;
      readonly checks: readonly Check[];
    }
  | { readonly kind: "number"; readonly whole: boolean; readonly checks: readonly NumberCheck[] }
  | { readonly kind: "bool" | "null" | "unknown" | "json" }
  | { readonly kind: "values"; readonly values: readonly Literal[] }
  | { readonly kind: "list"; readonly item: Node; readonly checks: readonly LengthCheck[] }
  | { readonly kind: "tuple"; readonly items: readonly Node[] }
  | { readonly kind: "object"; readonly fields: readonly Field[]; readonly refusesOthers: boolean }
  | { readonly kind: "record"; readonly key: Node; readonly value: Node }
  | { readonly kind: "union"; readonly options: readonly Node[] }
  | { readonly kind: "tagged"; readonly tag: string; readonly options: readonly Node[] }
  | { readonly kind: "nullable"; readonly inner: Node };

/** A schema that becomes a Rust type with a name of its own. */
export type DeclaredNode = Extract<Node, { kind: "values" | "object" | "union" | "tagged" }>;

export type Literal = string | number | boolean;

export interface Field {
  readonly name: string;
  readonly presence: "required" | "optional" | "default";
  /** JSON text of the default. */
  readonly defaultText?: string;
  readonly node: Node;
}

export interface LengthCheck {
  readonly bound: "Min" | "Max";
  readonly limit: number;
  readonly message: string | undefined;
}

export type Check =
  LengthCheck | { readonly bound: "Pattern"; readonly source: string; readonly message: string | undefined };

export interface NumberCheck {
  readonly bound: "Min" | "Max";
  readonly limit: number;
  readonly inclusive: boolean;
}

/** The schemas written inside this one. */
export function childNodes(node: Node): readonly Node[] {
  switch (node.kind) {
    case "list":
      return [node.item];
    case "tuple":
      return node.items;
    case "object":
      return node.fields.map((field) => field.node);
    case "record":
      return [node.key, node.value];
    case "union":
    case "tagged":
      return node.options;
    case "nullable":
      return [node.inner];
    case "ref":
    case "text":
    case "number":
    case "bool":
    case "null":
    case "unknown":
    case "json":
    case "values":
      return [];
  }
}

/** Reads zod schemas; `nameOf` answers the exported name of a schema, which becomes a reference. */
export class SchemaReader {
  readonly #nameOf: (schema: ZodSchema) => string | undefined;

  constructor(nameOf: (schema: ZodSchema) => string | undefined) {
    this.#nameOf = nameOf;
  }

  /** A schema where it is used: a reference when it has a name. */
  use(schema: ZodSchema): Node {
    const name = this.#nameOf(schema);
    return name === undefined ? this.define(schema) : { kind: "ref", name };
  }

  /** The schema itself. */
  define(schema: ZodSchema): Node {
    const def = schema._zod.def;
    // zod turns the text form `z.x("message")` into a function here too; no contract uses it.
    if (def.error !== undefined && def.type !== "string") fail(def, "a message of its own");
    switch (def.type) {
      case "string":
        return textNode(def);
      case "number":
        return numberNode(def);
      case "boolean":
        return { kind: "bool" };
      case "null":
      case "unknown":
        return { kind: def.type };
      case "literal":
      case "enum":
        return { kind: "values", values: literals(def) };
      case "array":
        return { kind: "list", item: this.use(child(def, "element")), checks: lengthChecks(def) };
      case "tuple":
        if (def.rest != null) fail(def, "a rest");
        return { kind: "tuple", items: (def.items ?? []).map((item) => this.use(item)) };
      case "object":
        return this.#object(def);
      case "record":
        if (def.mode !== undefined) fail(def, "a mode");
        return {
          kind: "record",
          key: this.use(child(def, "keyType")),
          value: this.use(child(def, "valueType")),
        };
      case "union":
        return this.#union(def);
      case "nullable":
        return { kind: "nullable", inner: this.use(child(def, "innerType")) };
      case "lazy":
        if (!isJson(schema)) fail(def, "a getter other than z.json()");
        return { kind: "json" };
      default:
        return fail(def, "an unknown type");
    }
  }

  #object(def: ZodDef): Node {
    const others = def.catchall?._zod.def.type;
    if (others !== undefined && others !== "never") fail(def, "a catchall");
    if ((def.checks ?? []).length > 0) fail(def, "checks");
    const fields = Object.entries(def.shape ?? {}).map(([name, schema]) => this.#field(name, schema));
    return { kind: "object", fields, refusesOthers: others === "never" };
  }

  #field(name: string, schema: ZodSchema): Field {
    const def = schema._zod.def;
    if (def.type === "optional") {
      const inner = this.#field(name, child(def, "innerType"));
      return inner.presence === "required" ? { ...inner, presence: "optional" } : inner;
    }
    if (def.type === "default") {
      const node = this.use(child(def, "innerType"));
      return { name, presence: "default", defaultText: JSON.stringify(def.defaultValue), node };
    }
    return { name, presence: "required", node: this.use(schema) };
  }

  #union(def: ZodDef): Node {
    const options = (def.options ?? []).map((option) => this.use(option));
    if (def.discriminator !== undefined) return { kind: "tagged", tag: def.discriminator, options };
    // `null` as an option reads as nullable; zod's issues are the same.
    const others = options.filter((option) => option.kind !== "null");
    const union: Node = { kind: "union", options: others };
    return others.length === options.length ? union : { kind: "nullable", inner: union };
  }
}

function fail(def: ZodDef, what: string): never {
  throw new Error(`The generator does not know ${what} on a zod schema of type ${def.type}`);
}

function child(def: ZodDef, key: "element" | "innerType" | "keyType" | "valueType"): ZodSchema {
  return def[key] ?? fail(def, `a missing ${key}`);
}

function literals(def: ZodDef): Literal[] {
  const values = def.type === "enum" ? Object.values(def.entries ?? {}) : (def.values ?? []);
  return values.map((value) =>
    typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? value
      : fail(def, "a literal that is not a text, number or boolean"),
  );
}

/** Whether a lazy schema is `z.json()`: a union of the six JSON types that refers to itself. */
function isJson(schema: ZodSchema): boolean {
  const union = schema._zod.def.getter?.()._zod.def;
  const types = union?.options?.map((option) => option._zod.def.type).join();
  const [list, record] = [union?.options?.[4]?._zod.def.element, union?.options?.[5]?._zod.def.valueType];
  return types === "string,number,boolean,null,array,record" && list === schema && record === schema;
}

const checkDefs = (def: ZodDef): ZodCheckDef[] => (def.checks ?? []).map((check) => check._zod.def);

/** A check's own message; the generator needs it to be a fixed text. */
function messageOf(def: ZodCheckDef): string | undefined {
  return def.error?.({});
}

function lengthCheck(def: ZodDef, check: ZodCheckDef): LengthCheck {
  const message = messageOf(check);
  if (check.abort) fail(def, "an aborting check");
  if (check.check === "min_length" && check.minimum !== undefined)
    return { bound: "Min", limit: check.minimum, message };
  if (check.check === "max_length" && check.maximum !== undefined)
    return { bound: "Max", limit: check.maximum, message };
  return fail(def, `the check ${check.check}`);
}

const lengthChecks = (def: ZodDef): LengthCheck[] => checkDefs(def).map((check) => lengthCheck(def, check));

function textNode(def: ZodDef): Node {
  const { format } = def;
  if (format !== undefined && format !== "base64" && format !== "url") fail(def, `the format ${format}`);
  const checks = checkDefs(def).map((check): Check => {
    if (check.check !== "string_format") return lengthCheck(def, check);
    if (check.format !== "regex" || check.pattern === undefined || check.pattern.flags !== "" || check.abort)
      return fail(def, "a string check other than a regex without flags");
    return { bound: "Pattern", source: check.pattern.source, message: messageOf(check) };
  });
  return { kind: "text", format, checks };
}

function numberNode(def: ZodDef): Node {
  let whole = def.format === "safeint";
  if (def.format !== undefined && !whole) fail(def, `the format ${def.format}`);
  const checks: NumberCheck[] = [];
  for (const check of checkDefs(def)) {
    if (check.error !== undefined || check.abort) fail(def, "a check with a message");
    const inclusive = check.inclusive === true;
    if (check.check === "number_format" && check.format === "safeint" && checks.length === 0) whole = true;
    else if (check.check === "greater_than" && check.value !== undefined)
      checks.push({ bound: "Min", limit: check.value, inclusive });
    else if (check.check === "less_than" && check.value !== undefined)
      checks.push({ bound: "Max", limit: check.value, inclusive });
    else fail(def, `the check ${check.check}`);
  }
  return { kind: "number", whole, checks };
}
