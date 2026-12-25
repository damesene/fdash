import * as contracts from "@fdash-app/contracts";
import { childNodes, type Node, SchemaReader } from "./ir.ts";
import { typeName } from "./names.ts";
import { type ContractSources, readSources } from "./sources.ts";
import { isZodSchema, type ZodSchema } from "./zod-schema.ts";

/** One exported schema, or a part of a route or user data declaration that is written in place. */
export interface NamedSchema {
  /** Unique across both namespaces: the runtime's names have the prefix `pluginRuntime.`. */
  readonly key: string;
  readonly exportName: string;
  readonly module: string;
  readonly type: string;
  readonly schema: ZodSchema;
}

/** An exported value that is not a schema. */
export interface NamedValue {
  readonly name: string;
  readonly module: string;
  readonly value: unknown;
}

/** Everything the contracts export, with its place in Rust. */
export class Registry {
  readonly schemas: readonly NamedSchema[];
  /** Second names of a schema, with the key of the first. */
  readonly aliases: readonly (NamedSchema & { readonly of: string })[];
  readonly values: readonly NamedValue[];
  readonly files: ReadonlyMap<string, string>;
  readonly #byKey: ReadonlyMap<string, NamedSchema>;
  readonly #reader: SchemaReader;
  readonly #nodes = new Map<string, Node>();

  constructor() {
    const main = readSources(false);
    const runtime = readSources(true);
    const { pluginRuntime, ...exported } = contracts;
    const entries = [
      ...namespace(exported, main, ""),
      ...namespace(pluginRuntime, runtime, "pluginRuntime."),
    ];
    const exportedSchemas = entries.flatMap((entry) => ("schema" in entry ? [entry] : []));
    const known = new Set(exportedSchemas.map(({ schema }) => schema));
    this.values = entries.flatMap((entry) => ("value" in entry ? [entry] : []));
    const all = [
      ...exportedSchemas,
      ...userDataValues(this.values, known),
      ...moduleSettings(this.values, known),
      ...routeParts(known),
    ];
    this.files = new Map([...main.files, ...runtime.files]);
    const keys = new Map<ZodSchema, string>();
    for (const { key, schema } of all) if (!keys.has(schema)) keys.set(schema, key);
    this.schemas = all.filter(({ key, schema }) => keys.get(schema) === key);
    this.aliases = all.flatMap((entry) => {
      const of = keys.get(entry.schema);
      return of === undefined || of === entry.key ? [] : [{ ...entry, of }];
    });
    this.#byKey = new Map(this.schemas.map((entry) => [entry.key, entry]));
    this.#reader = new SchemaReader((schema) => keys.get(schema));
  }

  get(key: string): NamedSchema {
    const found = this.#byKey.get(key);
    if (found === undefined) throw new Error(`Unknown schema ${key}`);
    return found;
  }

  /** The entry of a schema that has a name. */
  find(schema: unknown): NamedSchema {
    const node = isZodSchema(schema) ? this.#reader.use(schema) : undefined;
    if (node?.kind !== "ref") throw new Error("A schema without a name");
    return this.get(node.name);
  }

  node(key: string): Node {
    let node = this.#nodes.get(key);
    if (node === undefined) {
      node = this.#reader.define(this.get(key).schema);
      this.#nodes.set(key, node);
    }
    return node;
  }

  resolve(node: Node): Node {
    return node.kind === "ref" ? this.resolve(this.node(node.name)) : node;
  }

  /** Whether a value of `from` directly holds one of `to`, without a list in between. */
  holds(from: string, to: string, seen = new Set<string>()): boolean {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return directRefs(this.node(from)).some((name) => this.holds(name, to, seen));
  }
}

function directRefs(node: Node): string[] {
  if (node.kind === "ref") return [node.name];
  const isList = node.kind === "list" || node.kind === "record";
  return isList ? [] : childNodes(node).flatMap(directRefs);
}

function namespace(exported: object, sources: ContractSources, prefix: string): (NamedSchema | NamedValue)[] {
  return (
    Object.entries(exported)
      .filter(([, value]) => typeof value !== "function")
      // Only a native module lists its exports by name; Vitest's do not.
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, value]: [string, unknown]) => {
        const module = sources.moduleOf.get(name);
        if (module === undefined) throw new Error(`No file of the contracts declares ${name}`);
        if (!isZodSchema(value)) return { name, module, value };
        const type = typeName(sources.typeOf.get(name) ?? name.replace(/Schema$/, ""));
        return { key: `${prefix}${name}`, exportName: name, module, type, schema: value };
      })
  );
}

/** The module of the route table and of the schemas the routes write in place. */
export const ROUTES_MODULE = "routes";
const ROUTE_PARTS = ["params", "query", "body", "response"] as const;

/** The schemas that user data declarations write in place. */
function userDataValues(values: readonly NamedValue[], known: ReadonlySet<ZodSchema>): NamedSchema[] {
  return contracts.USER_DATA_DEFINITIONS.flatMap((definition) => {
    const schema: unknown = definition.schema;
    const declared = values.find(({ value }) => value === definition);
    if (declared === undefined || !isZodSchema(schema) || known.has(schema)) return [];
    const type = typeName(`${declared.name}-value`);
    return [{ key: `data.${type}`, exportName: type, module: declared.module, type, schema }];
  });
}

/** The schemas that the settings of modules write in place, beside the list of these settings. */
function moduleSettings(values: readonly NamedValue[], known: ReadonlySet<ZodSchema>): NamedSchema[] {
  const list = values.find(({ value }) => value === contracts.MODULE_SETTINGS);
  if (list === undefined) throw new Error("MODULE_SETTINGS is not exported");
  return Object.entries(contracts.MODULE_SETTINGS).flatMap(([key, { schema }]) => {
    if (!isZodSchema(schema) || known.has(schema)) return [];
    const type = typeName(`${key.replace(".", "-")}-setting`);
    return [{ key: `setting.${key}`, exportName: type, module: list.module, type, schema }];
  });
}

function routeParts(known: ReadonlySet<ZodSchema>): NamedSchema[] {
  return Object.entries(contracts.routes).flatMap(([route, contract]: [string, contracts.RouteContract]) =>
    ROUTE_PARTS.flatMap((part) => {
      const schema: unknown = contract[part];
      if (!isZodSchema(schema) || known.has(schema)) return [];
      const type = typeName(`${route}-${part}`);
      return [{ key: `route.${type}`, exportName: type, module: ROUTES_MODULE, type, schema }];
    }),
  );
}
